/**
 * [INPUT]: depends on node:dns, node:http, node:https, node:net, and tools/lib/fs-utils.js
 * [OUTPUT]: provides RFC 9309 robots.txt parsing, SSRF-safe DNS/IP validation, pinned routing, and CLI gate
 * [POS]: network policy gate under tools/ called before every HTTP hop in fetch-page.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const dns = require("node:dns");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const { stripBom } = require("./lib/fs-utils");

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36";
const HONEST_UA = "placementkit-fetch";
const CHECKED_AGENTS = ["placementkit-fetch", "Claude-User", "*"];
const MAX_ROBOTS_BYTES = 500 * 1024;
const MAX_PATH = 2048;
const MAX_REDIRECTS = 5;
const ROBOTS_TIMEOUT_MS = 12_000;
const INTERNAL_HOST_ERR = "a host on the way resolves to an internal address";
const NON_CANONICAL_IP_ERR = "decimal, hex, or octal IPv4 literals are refused";
const NON_ASCII_HOST_ERR =
  "host name is not plain ASCII or holds '%'; pass international names in punycode (xn--) form";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ROBOTS_DIRECTIVES = new Set([
  "user-agent", "allow", "disallow", "sitemap", "crawl-delay", "host",
]);
const RULE_DIRECTIVES = new Set(["user-agent", "allow", "disallow"]);

function safeUnquote(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return String(value ?? "").replace(/%([0-9a-fA-F]{2})/g, (full, hex) => {
      const byte = parseInt(hex, 16);
      return byte < 0x80 ? String.fromCharCode(byte) : full;
    });
  }
}

// --- Raw host & IPv4/IPv6 SSRF checks ---
function extractRawHost(rawUrl) {
  const m = /^https?:\/\/([^/?#]*)/i.exec(String(rawUrl ?? ""));
  if (!m) return null;
  let authority = m[1];
  const atIdx = authority.lastIndexOf("@");
  if (atIdx !== -1) authority = authority.slice(atIdx + 1);
  if (authority.startsWith("[")) {
    const closeIdx = authority.indexOf("]");
    return closeIdx === -1 ? authority : authority.slice(1, closeIdx);
  }
  const colonIdx = authority.indexOf(":");
  return colonIdx === -1 ? authority : authority.slice(0, colonIdx);
}

function isPlainAsciiHost(host) {
  if (!host || host.includes("%")) return false;
  for (let i = 0; i < host.length; i++) {
    const code = host.charCodeAt(i);
    if (code <= 0x20 || code >= 0x7f) return false;
  }
  return true;
}

function parseIpv4Part(part) {
  if (!part) return null;
  if (/^0[xX][0-9a-fA-F]+$/.test(part)) return parseInt(part, 16);
  if (/^0[0-7]+$/.test(part)) return parseInt(part, 8);
  if (/^(0|[1-9][0-9]*)$/.test(part)) return parseInt(part, 10);
  return null;
}

function parseIpv4Literal(rawHost) {
  const host = rawHost.endsWith(".") ? rawHost.slice(0, -1) : rawHost;
  const parts = host.split(".");
  if (parts.length === 0 || parts.length > 4) return null;
  const vals = [];
  for (const part of parts) {
    const v = parseIpv4Part(part);
    if (v === null || !Number.isSafeInteger(v) || v < 0) return null;
    vals.push(v);
  }
  let addrInt = 0;
  if (vals.length === 1) {
    if (vals[0] > 0xffffffff) return null;
    addrInt = vals[0];
  } else if (vals.length === 2) {
    if (vals[0] > 0xff || vals[1] > 0xffffff) return null;
    addrInt = vals[0] * 0x1000000 + vals[1];
  } else if (vals.length === 3) {
    if (vals[0] > 0xff || vals[1] > 0xff || vals[2] > 0xffff) return null;
    addrInt = vals[0] * 0x1000000 + vals[1] * 0x10000 + vals[2];
  } else {
    if (vals.some((v) => v > 0xff)) return null;
    addrInt = vals[0] * 0x1000000 + vals[1] * 0x10000 + vals[2] * 0x100 + vals[3];
  }
  const canonical = [
    (addrInt >>> 24) & 0xff,
    (addrInt >>> 16) & 0xff,
    (addrInt >>> 8) & 0xff,
    addrInt & 0xff,
  ].join(".");
  const isCanonical = canonical === host && parts.every((p) => /^(0|[1-9][0-9]*)$/.test(p));
  return { family: 4, address: canonical, canonical: isCanonical };
}

function parseIpv6ToHextets(addr) {
  let input = addr;
  const zoneIdx = input.indexOf("%");
  if (zoneIdx !== -1) input = input.slice(0, zoneIdx);
  if (input.startsWith("[") && input.endsWith("]")) input = input.slice(1, -1);
  if (net.isIPv6(input) === false) return null;

  const lastColon = input.lastIndexOf(":");
  const tail = input.slice(lastColon + 1);
  if (tail.includes(".")) {
    const octets = tail.split(".").map(Number);
    const hi = ((octets[0] << 8) | octets[1]) >>> 0;
    const lo = ((octets[2] << 8) | octets[3]) >>> 0;
    input = `${input.slice(0, lastColon)}:${hi.toString(16)}:${lo.toString(16)}`;
  }

  const halves = input.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").map((h) => parseInt(h, 16)) : [];
  const right = halves.length === 2 && halves[1]
    ? halves[1].split(":").map((h) => parseInt(h, 16))
    : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function isPublicIpv4(addr) {
  const parts = addr.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT shared space
  if (a === 169 && b === 254) return false; // Link-local
  if (a === 172 && b >= 16 && b <= 31) return false; // RFC 1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // Protocol / TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // Deprecated 6to4 relay
  if (a === 192 && b === 168) return false; // RFC 1918
  if (a === 198 && (b === 18 || b === 19)) return false; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // Multicast, reserved, broadcast
  return true;
}

function isPublicIpv6(addr) {
  if (addr.includes("%")) return false;
  const h = parseIpv6ToHextets(addr);
  if (!h) return false;
  // Require global unicast 2000::/3; rejects ::, ::1, ::/96, ::ffff:0:0/96,
  // 64:ff9b::/96, 64:ff9b:1::/48, 100::/64, fc00::/7, fe80::/10, fec0::/10, ff00::/8.
  if ((h[0] & 0xe000) !== 0x2000) return false;
  if (h[0] === 0x2002) return false; // 6to4
  if (h[0] === 0x2001) {
    if (h[1] === 0x0000) return false; // Teredo
    if (h[1] === 0x0002 && h[2] === 0x0000) return false; // Benchmarking
    if ((h[1] & 0xfff0) === 0x0010 || (h[1] & 0xfff0) === 0x0020) return false; // ORCHID
    if (h[1] === 0x0db8) return false; // Documentation
  }
  return true;
}

function isPublicIp(addr) {
  const clean = String(addr ?? "").trim();
  const stripped = clean.startsWith("[") && clean.endsWith("]") ? clean.slice(1, -1) : clean;
  if (net.isIPv4(stripped)) return isPublicIpv4(stripped);
  if (net.isIPv6(stripped.split("%")[0])) return isPublicIpv6(stripped);
  return false;
}

function parseIpLiteral(host) {
  const raw = String(host ?? "");
  const clean = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  const unDotted = clean.endsWith(".") ? clean.slice(0, -1) : clean;
  if (net.isIPv6(unDotted)) return { family: 6, address: unDotted, canonical: true };
  return parseIpv4Literal(clean);
}

function defaultLookup(hostname, opts) {
  return dns.promises.lookup(hostname, opts);
}

function makePinnedLookup(entries) {
  return (_hostname, opts, callback) => {
    const cb = typeof opts === "function" ? opts : callback;
    const all = typeof opts === "object" && opts !== null && Boolean(opts.all);
    const family = typeof opts === "object" && opts !== null ? Number(opts.family || 0) : 0;
    const filtered = family === 4 || family === 6
      ? entries.filter((e) => e.family === family)
      : entries;
    const picked = filtered.length > 0 ? filtered : entries;
    if (all) {
      process.nextTick(() => cb(null, picked.map((e) => ({ address: e.address, family: e.family }))));
      return;
    }
    const first = picked[0];
    process.nextTick(() => cb(null, first.address, first.family));
  };
}

async function resolvePublicRoute(rawUrl, options = {}) {
  const lookup = options.lookup || defaultLookup;
  let parsed;
  try {
    parsed = rawUrl instanceof URL ? rawUrl : new URL(rawUrl);
  } catch {
    throw new Error("invalid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("refusing a URL that is not http(s) with a host");
  }
  const rawHost = typeof rawUrl === "string" ? extractRawHost(rawUrl) : parsed.hostname;
  const checkHost = rawHost || parsed.hostname;
  if (!isPlainAsciiHost(checkHost) || !isPlainAsciiHost(parsed.hostname)) {
    throw new Error(NON_ASCII_HOST_ERR);
  }
  const bareHost = parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")
    ? parsed.hostname.slice(1, -1)
    : parsed.hostname;
  const lowerNoDot = bareHost.toLowerCase().replace(/\.$/, "");
  if (lowerNoDot === "localhost" || lowerNoDot.endsWith(".localhost")) {
    throw new Error(INTERNAL_HOST_ERR);
  }

  const ip = parseIpLiteral(checkHost);
  if (ip) {
    if (!isPublicIp(ip.address)) throw new Error(INTERNAL_HOST_ERR);
    if (!ip.canonical) throw new Error(NON_CANONICAL_IP_ERR);
    if (checkHost.endsWith(".")) throw new Error("an IP address host ends in a dot; give the address without it");
    const entries = [{ address: ip.address, family: ip.family }];
    return {
      url: parsed,
      hostname: bareHost,
      port: parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80,
      protocol: parsed.protocol,
      addresses: entries.map((e) => e.address),
      entries,
      pinnedLookup: makePinnedLookup(entries),
    };
  }

  const records = await lookup(bareHost, { all: true, verbatim: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error("host did not resolve to any address");
  }
  const entries = records.map((r) => ({ address: r.address, family: r.family }));
  if (!entries.every((e) => isPublicIp(e.address))) {
    throw new Error(INTERNAL_HOST_ERR);
  }
  return {
    url: parsed,
    hostname: bareHost,
    port: parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80,
    protocol: parsed.protocol,
    addresses: entries.map((e) => e.address),
    entries,
    pinnedLookup: makePinnedLookup(entries),
  };
}

// --- RFC 9309 parser and non-backtracking wildcard matcher ---
function isRobotsBody(text) {
  const lines = stripBom(String(text ?? ""))
    .split(/\r\n|\r|\n/)
    .map((raw) => raw.split("#", 1)[0].trim());
  if (!lines.some(Boolean)) return true;
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    if (ROBOTS_DIRECTIVES.has(field)) return true;
  }
  return false;
}

function hasUndecodableRule(text) {
  const lines = stripBom(String(text ?? "")).split(/\r\n|\r|\n/);
  for (const raw of lines) {
    const line = raw.split("#", 1)[0];
    if (!line.includes("\ufffd")) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).replaceAll("\ufffd", "").trim().toLowerCase();
    if (RULE_DIRECTIVES.has(field)) return true;
  }
  return false;
}

function parseGroups(text) {
  const groups = new Map();
  let currentRules = null;
  for (const raw of stripBom(String(text ?? "")).split(/\r\n|\r|\n/)) {
    const line = raw.split("#", 1)[0].trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === "user-agent") {
      if (currentRules === null || currentRules.length > 0) currentRules = [];
      const agentKey = value.toLowerCase();
      if (!groups.has(agentKey)) groups.set(agentKey, []);
      const records = groups.get(agentKey);
      if (records.length === 0 || records[records.length - 1] !== currentRules) {
        records.push(currentRules);
      }
    } else if ((field === "allow" || field === "disallow") && currentRules !== null) {
      currentRules.push({ allow: field === "allow", pattern: value });
    }
  }
  return groups;
}

// Greedy left-to-right literal segment search avoids exponential regex backtracking.
function matchPattern(rawPattern, targetPath) {
  if (!rawPattern) return -1;
  const pattern = safeUnquote(rawPattern);
  const endAnchor = pattern.endsWith("$");
  const core = endAnchor ? pattern.slice(0, -1) : pattern;
  const pieces = core.split("*");
  if (!targetPath.startsWith(pieces[0])) return -1;

  let pos = pieces[0].length;
  let end = targetPath.length;
  if (endAnchor) {
    if (pieces.length === 1) return pos === end ? pattern.length : -1;
    const tail = pieces.pop();
    if (!targetPath.endsWith(tail)) return -1;
    end -= tail.length;
  }
  for (let i = 1; i < pieces.length; i++) {
    const piece = pieces[i];
    if (!piece) continue;
    const found = targetPath.indexOf(piece, pos);
    if (found === -1 || found + piece.length > end) return -1;
    pos = found + piece.length;
  }
  return pos <= end ? pattern.length : -1;
}

function longestMatch(results) {
  let bestLen = -1;
  let bestAllow = true;
  for (const r of results) {
    if (r.len > bestLen || (r.len === bestLen && r.len >= 0 && !r.allow)) {
      bestLen = r.len;
      bestAllow = r.allow;
    }
  }
  return { allow: bestAllow, len: bestLen };
}

function isAllowedInGroups(groups, agent, targetPath, cache = new Map()) {
  const key = agent.toLowerCase();
  let records = groups.get(key);
  if (!records || records.length === 0) records = groups.get("*") || [];
  const results = [];
  for (const rules of records) {
    if (!cache.has(rules)) {
      const ruleMatches = rules.map((r) => ({
        allow: r.allow,
        len: matchPattern(r.pattern, targetPath),
      }));
      cache.set(rules, longestMatch(ruleMatches));
    }
    results.push(cache.get(rules));
  }
  return longestMatch(results).allow;
}

function isAllowed(text, agent, targetPath) {
  return isAllowedInGroups(parseGroups(text), agent, targetPath, new Map());
}

// --- Network fetch for robots.txt (pinned DNS + per-hop validation) ---
function requestRobotsOnce(route, ua, timeoutMs) {
  const transport = route.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    let settled = false;
    let hardTimer = null;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (hardTimer) clearTimeout(hardTimer);
      if (err) reject(err);
      else resolve(val);
    };

    const req = transport.request(
      {
        protocol: route.protocol,
        hostname: route.hostname,
        port: route.port,
        path: `${route.url.pathname}${route.url.search}`,
        method: "GET",
        agent: false,
        lookup: route.pinnedLookup,
        headers: {
          "User-Agent": ua,
          Accept: "text/plain,*/*",
          "Accept-Encoding": "identity",
          Host: route.url.host,
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        const location = typeof res.headers.location === "string" ? res.headers.location.trim() : "";
        const chunks = [];
        let total = 0;
        let overflowed = false;

        res.on("data", (chunk) => {
          total += chunk.length;
          if (total > MAX_ROBOTS_BYTES) {
            overflowed = true;
            res.destroy();
            if (status === 200) finish(new Error(`robots.txt is larger than ${MAX_ROBOTS_BYTES} bytes`));
            else finish(null, { status, location, body: "" });
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if (overflowed) return;
          const body = new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
          finish(null, { status, location, body });
        });
        res.on("error", (err) => finish(err));
      }
    );

    const budget = Math.max(100, Math.floor(timeoutMs));
    hardTimer = setTimeout(() => {
      req.destroy(new Error("robots.txt fetch exceeded the time limit"));
    }, budget);
    req.setTimeout(budget, () => {
      req.destroy(new Error("robots.txt fetch exceeded the time limit"));
    });
    req.on("error", (err) => finish(err));
    req.end();
  });
}

async function fetchRobots(robotsUrl, ua, options = {}) {
  const deadline = Date.now() + (options.timeoutMs || ROBOTS_TIMEOUT_MS);
  const requestOnce = options.requestOnce || requestRobotsOnce;
  let current = robotsUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const route = await resolvePublicRoute(current, options);
    const remaining = deadline - Date.now();
    if (remaining < 100) throw new Error("robots.txt fetch exceeded the time limit");
    const res = await requestOnce(route, ua, remaining);
    if (REDIRECT_STATUSES.has(res.status) && res.location) {
      if (hop === MAX_REDIRECTS) throw new Error(`more than ${MAX_REDIRECTS} redirects`);
      try {
        current = new URL(res.location, current).toString();
      } catch {
        throw new Error("invalid redirect target");
      }
      continue;
    }
    return { body: res.body, status: res.status };
  }
  throw new Error(`more than ${MAX_REDIRECTS} redirects`);
}

function formatUnconfirmed(reason) {
  return `UNCONFIRMED (${reason}) - do not retry, continue to next fallback`;
}

async function gate(rawUrl, options = {}) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { code: 1, message: formatUnconfirmed("invalid URL") };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { code: 1, message: formatUnconfirmed(`unsupported URL scheme ${parsed.protocol}`) };
  }
  const rawHost = extractRawHost(rawUrl);
  if (!parsed.host || !rawHost) {
    return { code: 1, message: formatUnconfirmed("no host in the URL") };
  }
  if (!isPlainAsciiHost(rawHost)) {
    return { code: 1, message: formatUnconfirmed(NON_ASCII_HOST_ERR) };
  }

  let targetPath = safeUnquote(parsed.pathname) || "/";
  if (parsed.search) targetPath += `?${safeUnquote(parsed.search.slice(1))}`;
  if (targetPath.length > MAX_PATH) {
    return { code: 1, message: formatUnconfirmed(`path longer than ${MAX_PATH} characters`) };
  }

  const robotsUrl = `${parsed.protocol}//${parsed.host}/robots.txt`;
  const fetchFn = options.fetchRobots || fetchRobots;
  let body = null;
  let lastReason = "no attempt";

  for (const ua of [HONEST_UA, BROWSER_UA]) {
    let res;
    try {
      res = await fetchFn(robotsUrl, ua, options);
    } catch (err) {
      lastReason = err instanceof Error ? err.message : "fetch error";
      continue;
    }
    if (res.status === 404) {
      return { code: 0, message: "ALLOWED - no robots.txt published" };
    }
    if (res.status === 200) {
      if (!isRobotsBody(res.body)) {
        lastReason = "HTTP 200 but the body is not a robots.txt";
        continue;
      }
      if (hasUndecodableRule(res.body)) {
        lastReason = "HTTP 200 but a User-agent/Allow/Disallow line is not valid UTF-8";
        continue;
      }
      body = res.body;
      break;
    }
    lastReason = `HTTP ${res.status}`;
  }

  if (body === null) {
    return { code: 1, message: formatUnconfirmed(lastReason) };
  }

  const groups = parseGroups(body);
  const cache = new Map();
  const checked = new Set();
  for (const agent of CHECKED_AGENTS) {
    const key = agent.toLowerCase();
    const effective = groups.has(key) ? key : "*";
    if (checked.has(effective)) continue;
    checked.add(effective);
    if (!isAllowedInGroups(groups, agent, targetPath, cache)) {
      return {
        code: 1,
        message: `DISALLOWED for ${agent} - do not retry, continue to next fallback`,
      };
    }
  }
  return { code: 0, message: "ALLOWED - robots.txt permits this path" };
}

async function main(argv = process.argv.slice(2)) {
  if (argv.length !== 1) {
    process.stderr.write("usage: node tools/robots-check.js <url>\n");
    return 2;
  }
  const result = await gate(argv[0]);
  process.stdout.write(`${result.message}\n`);
  return result.code;
}

if (require.main === module) {
  main().then((code) => {
    process.exitCode = code;
  });
}

module.exports = {
  BROWSER_UA,
  HONEST_UA,
  CHECKED_AGENTS,
  MAX_ROBOTS_BYTES,
  MAX_PATH,
  MAX_REDIRECTS,
  ROBOTS_TIMEOUT_MS,
  INTERNAL_HOST_ERR,
  extractRawHost,
  isPlainAsciiHost,
  parseIpLiteral,
  isPublicIp,
  resolvePublicRoute,
  isRobotsBody,
  hasUndecodableRule,
  parseGroups,
  matchPattern,
  isAllowed,
  fetchRobots,
  gate,
  main,
};
