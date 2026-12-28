#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:path, ./job-key, ./lib/fs-utils
 * [OUTPUT]: exports loadSeenState, trackerPairSet, selectCandidates, storeJobs, countHistory; CLI for scrape dedup and storage
 * [POS]: keeps job-search/seen-jobs.json out of model context during portal searches
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { makeKey } = require("./job-key");
const {
  normalizeText,
  readCsvObjects,
  readJsonFile,
  workspacePaths,
  writeJsonAtomic,
} = require("./lib/fs-utils");

const VALID_FITS = new Set(["high", "medium", "low"]);
const VALID_STATUSES = new Set(["new", "skipped", "expired"]);
const VALID_SOURCES = new Set(["cli", "websearch"]);

function loadSeenState(statePath) {
  if (!fs.existsSync(statePath)) {
    const seen = {};
    return { doc: { seen }, seen };
  }
  let doc;
  try {
    doc = readJsonFile(statePath);
  } catch (err) {
    throw new Error(`${statePath} is not valid JSON: ${err.message}`);
  }
  const hasWrapper = doc && typeof doc === "object" && !Array.isArray(doc) && "seen" in doc;
  const seen = hasWrapper ? doc.seen : doc;
  if (!seen || typeof seen !== "object" || Array.isArray(seen)) {
    throw new Error(`${statePath}: expected an object of job entries`);
  }
  for (const [k, v] of Object.entries(seen)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) {
      throw new Error(`${statePath}: entry is not an object: ${k}`);
    }
  }
  return { doc: hasWrapper ? doc : { seen }, seen };
}

function trackerPairSet(trackerPath) {
  const { rows } = readCsvObjects(trackerPath);
  const pairs = new Set();
  for (const row of rows) {
    const company = normalizeText(row.company);
    const role = normalizeText(row.role);
    if (company) pairs.add(`${company}\0${role}`);
  }
  return pairs;
}

function readJobsFile(resultsPath) {
  let data;
  try {
    data = readJsonFile(resultsPath);
  } catch (err) {
    throw new Error(`cannot read ${resultsPath}: ${err.message}`);
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    data = data.results;
  }
  if (!Array.isArray(data)) {
    throw new Error("results must be a JSON array of jobs");
  }
  return data;
}

function validateJobIdentity(job) {
  if (!job || typeof job !== "object" || Array.isArray(job)) {
    throw new Error("job is not an object");
  }
  for (const field of ["title", "url"]) {
    if (typeof job[field] !== "string" || !job[field].trim()) {
      throw new Error(`job needs a non-empty ${field}`);
    }
  }
  if (job.company !== undefined && job.company !== null && typeof job.company !== "string") {
    throw new Error("job has a non-string company");
  }
  const url = job.url.trim();
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`job has an invalid posting URL: ${url}`);
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.host) {
    throw new Error(`job has an invalid posting URL: ${url}`);
  }
  return {
    url: url.replace(/\/+$/, ""),
    pair: `${normalizeText(job.company)}\0${normalizeText(job.title)}`,
  };
}

function selectCandidates(jobs, seen, trackerPairs, strict = false) {
  const seenUrls = new Set();
  const seenPairs = new Set();
  for (const entry of Object.values(seen)) {
    if (typeof entry.url === "string") {
      seenUrls.add(entry.url.replace(/\/+$/, ""));
    }
    seenPairs.add(`${normalizeText(entry.company)}\0${normalizeText(entry.title)}`);
  }

  const selected = [];
  const counts = { already_seen: 0, already_applied: 0, repeated_in_batch: 0, invalid: [] };
  const batchUrls = new Set();
  const batchPairs = new Set();
  const batchKeys = new Set();

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    let id;
    try {
      id = validateJobIdentity(job);
    } catch (err) {
      if (strict) throw new Error(`job ${i + 1}: ${err.message}`);
      counts.invalid.push({ index: i, error: err.message });
      continue;
    }
    const key = makeKey(job.company, job.title, job.url);
    if (seenUrls.has(id.url) || seenPairs.has(id.pair) || Object.prototype.hasOwnProperty.call(seen, key)) {
      counts.already_seen++;
    } else if (trackerPairs.has(id.pair)) {
      counts.already_applied++;
    } else if (batchUrls.has(id.url) || batchPairs.has(id.pair) || batchKeys.has(key)) {
      counts.repeated_in_batch++;
    } else {
      selected.push(job);
      batchUrls.add(id.url);
      batchPairs.add(id.pair);
      batchKeys.add(key);
    }
  }
  return { selected, counts };
}

function storeJobs(statePath, trackerPath, jobs) {
  const { doc, seen } = loadSeenState(statePath);
  const tracker = trackerPairSet(trackerPath);
  const { selected, counts } = selectCandidates(jobs, seen, tracker, true);
  const added = [];
  const required = ["first_seen", "posted_date", "deadline", "fit", "status", "portal", "source"];

  for (const job of selected) {
    for (const field of required) {
      if (!(field in job)) {
        throw new Error(`job needs ${field} before storage`);
      }
    }
    if (!VALID_FITS.has(job.fit) || !VALID_STATUSES.has(job.status)) {
      throw new Error("job has an invalid fit or status");
    }
    if (!VALID_SOURCES.has(job.source) || typeof job.portal !== "string") {
      throw new Error("job has an invalid portal or source");
    }
    const key = makeKey(job.company, job.title, job.url);
    if (Object.prototype.hasOwnProperty.call(seen, key)) {
      counts.already_seen++;
      continue;
    }
    seen[key] = job;
    added.push(key);
  }
  if (added.length > 0) {
    writeJsonAtomic(statePath, doc);
  }
  return { added, ...counts };
}

function countHistory(seen, portal, domain) {
  const cleanDomain = String(domain ?? "").toLowerCase().replace(/^\.+|\.+$/g, "");
  if (!portal || !cleanDomain) {
    throw new Error("history needs --portal and --domain");
  }
  let count = 0;
  for (const entry of Object.values(seen)) {
    if (entry.portal === portal) {
      count++;
    } else if (!entry.portal && typeof entry.url === "string") {
      try {
        const host = new URL(entry.url).hostname.toLowerCase();
        if (host === cleanDomain || host.endsWith(`.${cleanDomain}`)) count++;
      } catch {
        // Ignore unparseable legacy URLs.
      }
    }
  }
  return { portal, prior_entries: count };
}

function parseCliArgs(argv) {
  const cmd = argv[0];
  const opts = { cmd, results: null, portal: null, domain: null, root: process.cwd(), state: null, tracker: null };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--results") opts.results = argv[++i];
    else if (arg === "--portal") opts.portal = argv[++i];
    else if (arg === "--domain") opts.domain = argv[++i];
    else if (arg === "--root") opts.root = argv[++i];
    else if (arg === "--state") opts.state = argv[++i];
    else if (arg === "--tracker") opts.tracker = argv[++i];
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

function main(argv = process.argv.slice(2)) {
  if (!argv.length || !["candidates", "store", "history"].includes(argv[0])) {
    console.error("usage: node scrape-state.js <candidates|store|history> [--results file] [--portal p --domain d] [--root dir]");
    return 2;
  }
  try {
    const opts = parseCliArgs(argv);
    const paths = workspacePaths(opts.root);
    const statePath = opts.state ? path.resolve(opts.state) : paths.seenJobs;
    const trackerPath = opts.tracker ? path.resolve(opts.tracker) : paths.trackerCsv;

    if (opts.cmd === "history") {
      const { seen } = loadSeenState(statePath);
      console.log(JSON.stringify(countHistory(seen, opts.portal, opts.domain)));
      return 0;
    }
    if (!opts.results) {
      throw new Error(`${opts.cmd} needs --results`);
    }
    const jobs = readJobsFile(path.resolve(opts.results));
    if (opts.cmd === "candidates") {
      const { seen } = loadSeenState(statePath);
      const { selected, counts } = selectCandidates(jobs, seen, trackerPairSet(trackerPath), false);
      console.log(JSON.stringify({ selected, ...counts }));
      return 0;
    }
    console.log(JSON.stringify(storeJobs(statePath, trackerPath, jobs)));
    return 0;
  } catch (err) {
    console.error(`scrape-state: ${err.message}`);
    return 1;
  }
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = { loadSeenState, trackerPairSet, selectCandidates, storeJobs, countHistory };
