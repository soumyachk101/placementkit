#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:path, ./lib/fs-utils (stripBom, todayIso, workspacePaths), ./report-data (load, when)
 * [OUTPUT]: exports collectStats and main CLI emitting privacy-safe name-free job-search totals
 * [POS]: privacy-preserving aggregate reporter; never prints company names, roles, URLs, paths, or exception text
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { stripBom, todayIso, workspacePaths } = require("./lib/fs-utils");
const { load, when } = require("./report-data");

const NOTE_NO_SCRAPE = "no scrape history found";
const NOTE_BAD_SCRAPE = "scrape history could not be read";
const NOTE_NO_TRACKER = "no application tracker found";
const NOTE_BAD_TRACKER = "application data could not be read";
const RESOLVED_DATE_RE = /\*\*Date resolved:\*\*\s*(\d{4}-\d{2}-\d{2})/;
const DAY_MS = 86_400_000;
const UTF8_FATAL = new TextDecoder("utf-8", { fatal: true });

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseDay(value, today) {
  if (typeof value !== "string") return null;
  return when(value.slice(0, 10), today);
}

function readSeenStats(seenPath, today, notes) {
  let exists = false;
  try {
    exists = fs.statSync(seenPath).isFile();
  } catch {
    exists = false;
  }
  if (!exists) {
    notes.push(NOTE_NO_SCRAPE);
    return { scanned: null, scored: null, portals: null, days: [] };
  }

  let parsed = null;
  try {
    const raw = fs.readFileSync(seenPath);
    parsed = JSON.parse(stripBom(UTF8_FATAL.decode(raw)));
  } catch {
    notes.push(NOTE_BAD_SCRAPE);
    return { scanned: null, scored: null, portals: null, days: [] };
  }

  const entries =
    isPlainObject(parsed) && isPlainObject(parsed.seen) ? parsed.seen : parsed;
  if (!isPlainObject(entries)) {
    notes.push(NOTE_BAD_SCRAPE);
    return { scanned: null, scored: null, portals: null, days: [] };
  }

  let scanned = 0;
  let scored = 0;
  const portalSet = new Set();
  const days = [];
  for (const val of Object.values(entries)) {
    scanned += 1;
    if (!isPlainObject(val)) continue;
    if (Object.prototype.hasOwnProperty.call(val, "rank_score")) scored += 1;
    if (typeof val.portal === "string" && val.portal.trim()) {
      portalSet.add(val.portal.trim());
    }
    const day = parseDay(val.first_seen, today);
    if (day) days.push(day);
  }
  return { scanned, scored, portals: portalSet.size, days };
}

function latestHireDate(data, today, todayMs) {
  let latest = null;
  for (const row of data.rows) {
    if (String(row.status ?? "").trim().toLowerCase() !== "hired") continue;
    if (!row._archiveKey) continue;
    const archive = data.archives.get(row._archiveKey);
    if (!archive) continue;
    const outcomePath = path.join(archive.dir, "outcome.md");
    let text;
    try {
      text = UTF8_FATAL.decode(fs.readFileSync(outcomePath));
    } catch {
      continue;
    }
    const match = RESOLVED_DATE_RE.exec(text);
    const resolved = match ? parseDay(match[1], today) : null;
    if (resolved && resolved.ms <= todayMs) {
      if (!latest || resolved.ms > latest.ms) latest = resolved;
    }
  }
  return latest;
}

function collectStats(root = ".", todayOverride = null) {
  const today = todayOverride || todayIso();
  const todayInfo = when(today, today);
  const todayMs = todayInfo ? todayInfo.ms : Date.now();
  const paths = workspacePaths(root);
  const notes = [];

  const seen = readSeenStats(paths.seenJobs, today, notes);
  let applications = null;
  let interviews = null;
  let offers = null;
  let hired = null;
  let trackerDays = [];
  let hire = null;

  let trackerExists = false;
  try {
    trackerExists = fs.statSync(paths.trackerCsv).isFile();
  } catch {
    trackerExists = false;
  }

  if (!trackerExists) {
    notes.push(NOTE_NO_TRACKER);
  } else {
    try {
      const data = load(root, today);
      [applications, interviews, offers, hired] = data.funnel.map((item) => item.count);
      trackerDays = data.rows.map((row) => parseDay(row.date, today)).filter(Boolean);
      hire = latestHireDate(data, today, todayMs);
    } catch {
      // Never leak paths, company names, or parser error strings.
      notes.push(NOTE_BAD_TRACKER);
    }
  }

  const allDays = [...seen.days, ...trackerDays];
  let daysToHire = null;
  let daysBasis = null;
  if (allDays.length > 0) {
    let startMs = allDays[0].ms;
    for (const day of allDays) {
      if (day.ms < startMs) startMs = day.ms;
    }
    const endMs = hire ? hire.ms : todayMs;
    const delta = Math.round((endMs - startMs) / DAY_MS);
    if (delta >= 0) {
      daysToHire = delta;
      daysBasis = hire ? "hire" : "today";
    }
  }

  return {
    postings_scanned: seen.scanned,
    postings_scored: seen.scored,
    portals_used: seen.portals,
    applications,
    interviews,
    offers,
    hired,
    days_to_hire: daysToHire,
    days_basis: daysBasis,
    notes,
  };
}

function parseArgs(argv) {
  let root = ".";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return { help: true, root };
    if (arg === "--root") {
      if (i + 1 >= argv.length) throw new Error("--root requires a value");
      root = argv[++i];
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return { help: false, root };
}

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch {
    process.stderr.write("Usage: node tools/search-stats.js [--root <dir>]\n");
    return 1;
  }
  if (opts.help) {
    process.stdout.write("Usage: node tools/search-stats.js [--root <dir>]\n");
    return 0;
  }
  process.stdout.write(`${JSON.stringify(collectStats(opts.root), null, 2)}\n`);
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  collectStats,
  main,
};
