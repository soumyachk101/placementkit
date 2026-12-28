#!/usr/bin/env node
/**
 * [INPUT]: depends on node:crypto, node:fs, node:path, ./lib/fs-utils
 * [OUTPUT]: exports slugify, makeKey, isCanonical, isLegacyShape, migrateState, auditState; CLI for key generation and state audits
 * [POS]: canonical job-key generator shared by scrape-state.js and rank-state.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { readJsonFile, workspacePaths, writeJsonAtomic } = require("./lib/fs-utils");

const COMPANY_MAX = 40;
const TITLE_MAX = 60;
const HASH_LEN = 6;
const NON_SLUG_RE = /[^a-z0-9]+/g;
const JOB_ID_RE = /(\d{6,})/;
const CANONICAL_RE = /^[a-z0-9][a-z0-9-]*_[a-z0-9][a-z0-9-]*$/;
const PART_RE = /^[a-z0-9][a-z0-9-]*$/;

const LATIN_FOLD = {
  ø: "o", Ø: "O",
  æ: "ae", Æ: "AE",
  œ: "oe", Œ: "OE",
  ß: "ss", ẞ: "SS",
  þ: "th", Þ: "TH",
  ð: "d", Ð: "D",
  đ: "d", Đ: "D",
  ł: "l", Ł: "L",
  ı: "i",
  ħ: "h", Ħ: "H",
  ĸ: "k",
  ŋ: "ng", Ŋ: "NG",
  ŧ: "t", Ŧ: "T",
};

function sha1Short(text) {
  return crypto.createHash("sha1").update(String(text), "utf8").digest("hex").slice(0, HASH_LEN);
}

function foldLatin(text) {
  let out = "";
  for (const ch of text) {
    out += LATIN_FOLD[ch] ?? ch;
  }
  return out;
}

function slugify(text) {
  if (!text) return "";
  const decomposed = String(text).normalize("NFKD");
  const folded = foldLatin(decomposed);
  let ascii = "";
  for (const ch of folded) {
    if (ch.charCodeAt(0) < 128) ascii += ch;
  }
  ascii = ascii.replace(/\+/g, "plus").replace(/#/g, "sharp");
  return ascii.toLowerCase().replace(NON_SLUG_RE, "-").replace(/^-+|-+$/g, "");
}

function lostLetters(text) {
  if (!text) return false;
  for (const ch of String(text).normalize("NFKD")) {
    if (ch.charCodeAt(0) < 128) continue;
    if (!/\p{L}/u.test(ch)) continue;
    if (!/\p{Script=Latin}/u.test(ch)) return true;
  }
  return false;
}

function capSlug(slug, limit) {
  if (slug.length <= limit) return slug;
  const digest = sha1Short(slug);
  return `${slug.slice(0, limit).replace(/-+$/g, "")}-${digest}`;
}

function makeKey(company, title, url = "") {
  let companySlug = capSlug(slugify(company), COMPANY_MAX);
  if (!companySlug || lostLetters(company)) {
    const clean = String(company ?? "").trim().normalize("NFC").toLowerCase();
    companySlug = clean
      ? companySlug
        ? `${companySlug}-${sha1Short(clean)}`
        : `company-${sha1Short(clean)}`
      : "unknown-company";
  }

  let titleSlug = capSlug(slugify(title), TITLE_MAX);
  if (!titleSlug || lostLetters(title)) {
    const fragment = titleSlug;
    const match = JOB_ID_RE.exec(String(url ?? ""));
    if (match) {
      titleSlug = fragment ? `${fragment}-${match[1]}` : match[1];
    } else {
      const basis = slugify(String(title || url || "").normalize("NFKD"));
      const digest = sha1Short(url ? String(url) : String(title ?? ""));
      titleSlug = fragment ? `${fragment}-${digest}` : basis || `untitled-${digest}`;
    }
  }
  return `${companySlug}_${titleSlug}`;
}

function isCanonical(key) {
  return Boolean(key) && CANONICAL_RE.test(key);
}

function isLegacyShape(key) {
  if (!key) return false;
  const parts = key.split("_");
  return parts.length > 2 && parts.every((p) => !p || PART_RE.test(p));
}

function loadSeen(filePath) {
  let doc;
  try {
    doc = readJsonFile(filePath);
  } catch (err) {
    return { error: `cannot read ${filePath}: ${err.message}` };
  }
  const hasWrapper = doc && typeof doc === "object" && !Array.isArray(doc) && "seen" in doc;
  const seen = hasWrapper ? doc.seen : doc;
  if (!seen || typeof seen !== "object" || Array.isArray(seen)) {
    return { error: `${filePath}: expected an object of job entries` };
  }
  for (const [k, v] of Object.entries(seen)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) {
      return { error: `${filePath}: entry is not an object: ${k}` };
    }
    if (v.url !== undefined && v.url !== null && typeof v.url !== "string") {
      return { error: `${filePath}: entry url is not a string: ${k}` };
    }
  }
  return { doc, seen, hasWrapper };
}

function findDrifted(seen) {
  return Object.entries(seen)
    .filter(
      ([k, v]) =>
        isCanonical(k) && k !== makeKey(v.company ?? "", v.title ?? "", v.url ?? "")
    )
    .map(([k]) => k);
}

function renamePass(seen) {
  const movers = new Map();
  for (const oldKey of findDrifted(seen)) {
    const entry = seen[oldKey];
    movers.set(oldKey, makeKey(entry.company ?? "", entry.title ?? "", entry.url ?? ""));
  }
  const blocked = [];
  let changed = true;
  while (changed) {
    changed = false;
    const claimed = new Set();
    for (const [oldKey, newKey] of Array.from(movers.entries())) {
      const heldByStatic = Object.prototype.hasOwnProperty.call(seen, newKey) && !movers.has(newKey);
      if (heldByStatic || claimed.has(newKey)) {
        blocked.push({ old: oldKey, new: newKey });
        movers.delete(oldKey);
        changed = true;
      } else {
        claimed.add(newKey);
      }
    }
  }
  return { movers, blocked };
}

function migrateState(filePath, loaded) {
  let current = { ...loaded.seen };
  const migrated = [];
  let collisions = [];
  const maxPasses = Object.keys(loaded.seen).length + 1;

  for (let i = 0; i < maxPasses; i++) {
    const { movers, blocked } = renamePass(current);
    collisions = blocked;
    if (movers.size === 0) break;
    const next = {};
    for (const [k, v] of Object.entries(current)) {
      const dest = movers.get(k) ?? k;
      next[dest] = v;
    }
    for (const [oldKey, newKey] of movers.entries()) {
      migrated.push({ old: oldKey, new: newKey });
    }
    current = next;
  }

  let backup = null;
  if (migrated.length > 0) {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "");
    backup = `${filePath}.bak-${stamp}`;
    fs.copyFileSync(filePath, backup);
    const output = loaded.hasWrapper ? { ...loaded.doc, seen: current } : current;
    writeJsonAtomic(filePath, output);
  }
  return { migrated, migrate_collisions: collisions, backup };
}

function auditState(filePath, doMigrate = false) {
  let loaded = loadSeen(filePath);
  if (loaded.error) return { ok: false, error: loaded.error };

  let migration = {};
  if (doMigrate) {
    migration = migrateState(filePath, loaded);
    if (migration.migrated.length > 0) {
      loaded = loadSeen(filePath);
      if (loaded.error) return { ok: false, error: loaded.error };
    }
  }

  const { seen } = loaded;
  const malformed = [];
  const legacy = [];
  const byUrl = new Map();
  for (const [k, entry] of Object.entries(seen)) {
    if (!isCanonical(k) && !isLegacyShape(k)) malformed.push(k);
    else if (isLegacyShape(k)) legacy.push(k);
    const normUrl = String(entry.url ?? "").replace(/\/+$/, "");
    if (normUrl) {
      const list = byUrl.get(normUrl) ?? [];
      list.push(k);
      byUrl.set(normUrl, list);
    }
  }
  const duplicateUrls = {};
  for (const [u, ks] of byUrl.entries()) {
    if (ks.length > 1) duplicateUrls[u] = ks;
  }
  const drift = findDrifted(seen);
  const report = {
    entries: Object.keys(seen).length,
    malformed_keys: malformed,
    legacy_three_part_keys: legacy,
    duplicate_urls: duplicateUrls,
    keys_not_matching_current_rule: drift.length,
    ...migration,
  };
  const ok = malformed.length === 0 && Object.keys(duplicateUrls).length === 0;
  return { ok, report };
}

function parseCliArgs(argv) {
  const opts = { company: null, title: null, url: "", audit: false, auditPath: null, migrate: false, root: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--company") opts.company = argv[++i];
    else if (arg === "--title") opts.title = argv[++i];
    else if (arg === "--url") opts.url = argv[++i] ?? "";
    else if (arg === "--root") opts.root = argv[++i];
    else if (arg === "--migrate") opts.migrate = true;
    else if (arg === "--audit") {
      opts.audit = true;
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        opts.auditPath = next;
        i++;
      }
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    console.error(`job-key: ${err.message}`);
    return 2;
  }
  if (opts.migrate && !opts.audit) {
    console.error("job-key: --migrate requires --audit");
    return 2;
  }
  if (opts.audit) {
    const target = opts.auditPath ? path.resolve(opts.auditPath) : workspacePaths(opts.root).seenJobs;
    const res = auditState(target, opts.migrate);
    if (res.error) {
      console.error(res.error);
      return 1;
    }
    console.log(JSON.stringify(res.report, null, 2));
    return res.ok ? 0 : 1;
  }
  if (opts.company === null || opts.title === null) {
    console.error("usage: node job-key.js --company <name> --title <title> [--url <url>] | --audit [path] [--migrate]");
    return 2;
  }
  console.log(makeKey(opts.company, opts.title, opts.url));
  return 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = { slugify, makeKey, isCanonical, isLegacyShape, migrateState, auditState };
