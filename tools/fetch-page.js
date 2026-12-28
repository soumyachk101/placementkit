/**
 * [INPUT]: depends on node:crypto, node:fs, node:http, node:https, node:os, node:path, node:zlib, robots-check.js, posting-guard.js
 * [OUTPUT]: provides GET-only robots-enforced HTTP fetcher with pinned DNS, decompression limits, charset decode, and CLI
 * [POS]: browser-header retry utility under tools/ used only after robots-check permits access
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { decodeHtmlEntities, decodePage, expandHome, isSafeOutput } = require("./posting-guard");
const { BROWSER_UA, MAX_REDIRECTS, gate, resolvePublicRoute } = require("./robots-check");

const ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const ACCEPT_LANGUAGE = "en-GB,en;q=0.9";
const ACCEPT_ENCODING = "gzip, deflate, br";
const TIMEOUT_MS = 45_000;
const MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_CHARS = 6000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function defaultOutPath(rawUrl) {
  const digest = crypto.createHash("sha1").update(String(rawUrl), "utf8").digest("hex").slice(0, 12);
  return path.join(os.tmpdir(), `fetch_page_${digest}.html`);
}

function writeBufferAtomic(targetPath, buffer) {
  const dir = path.dirname(path.resolve(targetPath));
  fs.mkdirSync(dir, { recursive: true });
  const base = path.basename(targetPath);
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure when rename did not run or already succeeded.
    }
    throw err;
  }
}

function validateOutPath(filePath) {
  const abs = path.resolve(filePath);
  const check = isSafeOutput(abs);
  if (!check.ok) {
    return { ok: false, reason: check.reason.replace("cleaned postings", "fetched content") };
  }
  return { ok: true, path: abs };
}

function stripTags(markup, limit = DEFAULT_MAX_CHARS) {
  let text = String(markup ?? "").replace(/<!--[\s\S]*?(?:-->|$)/g, " ");
  text = text.replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, " ");
  text = decodeHtmlEntities(text.replace(/<[^>]+>/g, " "));
  text = text.replace(/[ \t\u00a0]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  return text.slice(0, limit);
}

function createDecompressor(contentEncoding) {
  const enc = String(contentEncoding || "").trim().toLowerCase();
  if (!enc || enc === "identity") return null;
  if (enc === "gzip" || enc === "x-gzip") return zlib.createGunzip();
  if (enc === "deflate") return zlib.createInflate();
  if (enc === "br") return zlib.createBrotliDecompress();
  throw new Error(`unsupported content-encoding: ${enc}`);
}

function fetchOnce(route, timeoutMs, maxBytes = MAX_BYTES) {
  const transport = route.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    let settled = false;
    let hardTimer = null;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      if (hardTimer) clearTimeout(hardTimer);
      if (err) reject(err);
      else resolve(value);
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
          "User-Agent": BROWSER_UA,
          Accept: ACCEPT,
          "Accept-Language": ACCEPT_LANGUAGE,
          "Accept-Encoding": ACCEPT_ENCODING,
          Host: route.url.host,
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        const location = typeof res.headers.location === "string" ? res.headers.location.trim() : null;
        let stream = res;
        let decompressor = null;
        try {
          decompressor = createDecompressor(res.headers["content-encoding"]);
        } catch (err) {
          res.destroy();
          finish(err);
          return;
        }
        if (decompressor) {
          stream = res.pipe(decompressor);
          res.on("error", (err) => {
            decompressor.destroy();
            finish(err);
          });
        }

        const chunks = [];
        let total = 0;
        stream.on("data", (chunk) => {
          total += chunk.length;
          if (total > maxBytes) {
            res.destroy();
            if (decompressor) decompressor.destroy();
            finish(new Error(`response exceeds ${maxBytes} bytes after decompression`));
            return;
          }
          chunks.push(chunk);
        });
        stream.on("end", () => {
          finish(null, { status, location, body: Buffer.concat(chunks) });
        });
        stream.on("error", (err) => {
          res.destroy();
          finish(err);
        });
      }
    );

    const budget = Math.max(100, Math.floor(timeoutMs));
    hardTimer = setTimeout(() => {
      req.destroy(new Error("fetch exceeded the time limit"));
    }, budget);
    req.setTimeout(budget, () => {
      req.destroy(new Error("fetch exceeded the time limit"));
    });
    req.on("error", (err) => finish(err));
    req.end();
  });
}

async function fetchPage(rawUrl, options = {}) {
  const gateFn = options.gateFn || gate;
  const resolveRoute = options.resolveRoute || resolvePublicRoute;
  const requestOnce = options.requestOnce || fetchOnce;
  const timeoutMs = options.timeoutMs || TIMEOUT_MS;
  const maxBytes = options.maxBytes || MAX_BYTES;
  const logs = [];

  let current = rawUrl;
  let deadline = null;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    let parsed;
    try {
      parsed = new URL(current);
    } catch {
      throw new Error("redirect target is not a valid URL");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("redirect target is not http(s)");
    }

    const decision = await gateFn(current, options);
    logs.push(decision.message);
    if (decision.code !== 0) {
      return { refused: true, logs, message: decision.message };
    }

    if (deadline === null) deadline = Date.now() + timeoutMs;
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("fetch exceeded the time limit");

    const route = await resolveRoute(current, options);
    const res = await requestOnce(route, remaining, maxBytes);
    if (REDIRECT_STATUSES.has(res.status) && res.location) {
      if (redirects === MAX_REDIRECTS) {
        throw new Error(`more than ${MAX_REDIRECTS} redirects`);
      }
      try {
        current = new URL(res.location, current).toString();
      } catch {
        throw new Error("invalid redirect target");
      }
      continue;
    }

    return {
      refused: false,
      logs,
      status: res.status,
      body: res.body,
      finalUrl: current,
    };
  }
  throw new Error(`more than ${MAX_REDIRECTS} redirects`);
}

function parseCliArgs(argv) {
  const opts = { url: null, out: null, text: false, maxChars: DEFAULT_MAX_CHARS };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out") {
      if (i + 1 >= argv.length) return { error: "missing value for --out" };
      opts.out = argv[++i];
    } else if (arg === "--text") {
      opts.text = true;
    } else if (arg === "--max-chars") {
      if (i + 1 >= argv.length) return { error: "missing value for --max-chars" };
      const parsed = Number(argv[++i]);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return { error: "--max-chars must be a positive integer" };
      }
      opts.maxChars = parsed;
    } else if (arg.startsWith("-")) {
      return { error: `unknown argument: ${arg}` };
    } else if (opts.url === null) {
      opts.url = arg;
    } else {
      return { error: `unexpected argument: ${arg}` };
    }
  }
  if (!opts.url) return { error: "usage: node tools/fetch-page.js <url> [--out PATH] [--text] [--max-chars N]" };
  return opts;
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.error) {
    process.stderr.write(`fetch_page: ${opts.error}\n`);
    return 2;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(opts.url);
  } catch {
    process.stderr.write("fetch_page: invalid URL\n");
    return 2;
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    process.stderr.write(`fetch_page: only http(s) URLs are fetched, got scheme ${parsedUrl.protocol}\n`);
    return 2;
  }

  let outPath;
  try {
    const rawOut = opts.out !== null ? expandHome(opts.out) : defaultOutPath(opts.url);
    const check = validateOutPath(rawOut);
    if (!check.ok) {
      process.stderr.write(`fetch_page: ${check.reason}\n`);
      return 2;
    }
    outPath = check.path;
  } catch (err) {
    process.stderr.write(`fetch_page: cannot resolve --out path: ${err.message}\n`);
    return 2;
  }

  let result;
  try {
    result = await fetchPage(opts.url);
  } catch (err) {
    const detail = err instanceof Error ? err.message : "transport error";
    process.stderr.write(`fetch_page: ${detail}\n`);
    return 2;
  }

  for (const line of result.logs) process.stdout.write(`${line}\n`);
  if (result.refused) {
    process.stdout.write(
      "fetch_page: refused - robots.txt does not permit this path, so the browser-header retry did not run.\n"
    );
    return 1;
  }

  try {
    writeBufferAtomic(outPath, result.body);
  } catch (err) {
    process.stderr.write(`fetch_page: cannot write ${outPath}: ${err.message}\n`);
    return 2;
  }

  process.stdout.write(`HTTP ${result.status} size=${result.body.length} saved=${outPath}\n`);
  if (opts.text) {
    process.stdout.write("--- text ---\n");
    process.stdout.write(`${stripTags(decodePage(result.body), opts.maxChars)}\n`);
  }
  return 0;
}

if (require.main === module) {
  main().then((code) => {
    process.exitCode = code;
  });
}

module.exports = {
  ACCEPT,
  ACCEPT_LANGUAGE,
  ACCEPT_ENCODING,
  TIMEOUT_MS,
  MAX_BYTES,
  DEFAULT_MAX_CHARS,
  defaultOutPath,
  validateOutPath,
  stripTags,
  createDecompressor,
  fetchOnce,
  fetchPage,
  main,
};
