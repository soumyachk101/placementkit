#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:path, ./lib/fs-utils
 * [OUTPUT]: exports WEIGHTS, BANDS, computeOverallScore, verdictBand, companyKey, listCandidates, sweepDeadlines, applyResults
 * [POS]: state manager for fit ranking, deadline sweeps, retry floors, and prior-company signals
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  daysBetweenIso,
  normalizeText,
  parseIsoDate,
  readCsvObjects,
  readJsonFile,
  todayIso,
  workspacePaths,
  writeJsonAtomic,
} = require("./lib/fs-utils");

const WEIGHTS = [
  ["technical", 30],
  ["experience", 25],
  ["behavioral", 15],
  ["career", 30],
];

const BANDS = [
  [75, "Strong Fit"],
  [60, "Good Fit"],
  [45, "Moderate Fit"],
  [30, "Weak Fit"],
  [0, "Poor Fit"],
];

const AGENT_STATUSES = new Set(["scored", "expired", "unreachable"]);
const GATE_VERDICTS = new Set(["PASS", "FAIL", "FLAG"]);
const DEFAULT_LIMIT = 10;
const URGENT_DAYS = 7;
const UNREACHABLE_MAX_ATTEMPTS = 3;
const UNREACHABLE_MIN_MS = 48 * 3_600_000;
const FETCH_ERROR_MAX = 200;
const RETRY_FIELDS = ["fetch_attempts", "first_unreachable", "last_fetch_error"];

const LEGAL_FORMS = new Set(
  "ab ag aps as asa bv co corp corporation gmbh group holding holdings inc incorporated kg limited llc llp ltd nv oy oyj plc pte pty pvt sa sarl sas se spa srl".split(" ")
);

const COUNTRIES = [
  "australia", "austria", "belgium", "brazil", "canada", "china", "czech republic", "czechia",
  "denmark", "estonia", "finland", "france", "germany", "hong kong", "hungary", "iceland",
  "india", "indonesia", "ireland", "israel", "italy", "japan", "korea", "latvia", "lithuania",
  "luxembourg", "malaysia", "mexico", "netherlands", "new zealand", "norway", "philippines",
  "poland", "portugal", "romania", "saudi arabia", "singapore", "slovakia", "slovenia",
  "south africa", "south korea", "spain", "sweden", "switzerland", "taiwan", "thailand",
  "turkey", "turkiye", "united arab emirates", "united kingdom", "united states", "vietnam",
  "danmark", "deutschland", "nederland", "norge", "schweiz", "suomi", "sverige", "uk", "us", "usa", "uae",
]
  .map((name) => name.split(" ").map((w) => normalizeText(w)))
  .sort((a, b) => b.length - a.length);

function loadStateStrict(statePath) {
  if (!fs.existsSync(statePath)) {
    throw new Error(`${statePath} not found - run portal search first`);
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

function companyKey(name) {
  const words = String(name ?? "")
    .split(/\s+/)
    .map((w) => normalizeText(w))
    .filter(Boolean);
  while (words.length > 1) {
    if (LEGAL_FORMS.has(words[words.length - 1])) {
      words.pop();
      continue;
    }
    const matched = COUNTRIES.find(
      (c) => words.length > c.length && c.every((part, idx) => words[words.length - c.length + idx] === part)
    );
    if (!matched) break;
    words.splice(words.length - matched.length, matched.length);
  }
  return words.join("");
}

function exactTrackerPairs(rows) {
  const pairs = new Set();
  for (const row of rows) {
    const company = normalizeText(row.company);
    if (company) pairs.add(`${company}\0${normalizeText(row.role)}`);
  }
  return pairs;
}

function latestByCompany(rows) {
  const latest = new Map();
  for (const row of rows) {
    const key = companyKey(row.company);
    if (!key) continue;
    const iso = parseIsoDate(row.date);
    const sortKey = iso ?? "0000-00-00";
    const prev = latest.get(key);
    if (prev && sortKey < prev.sortKey) continue;
    const statusParts = String(row.status ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    latest.set(key, {
      sortKey,
      outcome: {
        company: String(row.company ?? "").trim(),
        status: statusParts.length ? statusParts.join("_") : null,
        role: String(row.role ?? "").trim() || null,
        date: iso,
      },
    });
  }
  const out = new Map();
  for (const [k, v] of latest.entries()) out.set(k, v.outcome);
  return out;
}

function entryLocationVerdict(entry) {
  if (entry.location_verdict) return entry.location_verdict;
  return ["PASS", "FAIL", "FLAG"].includes(entry.location) ? entry.location : null;
}

function decimalToFraction(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("score must be a finite number");
  }
  const str = String(value);
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(str);
  if (!match) throw new Error(`invalid numeric score: ${value}`);
  const sign = match[1] === "-" ? -1n : 1n;
  const intPart = match[2];
  const fracPart = match[3] ?? "";
  const exp = match[4] ? Number(match[4]) : 0;
  let num = sign * BigInt(intPart + fracPart);
  let scale = exp - fracPart.length;
  let den = 1n;
  if (scale >= 0) {
    num *= 10n ** BigInt(scale);
  } else {
    den = 10n ** BigInt(-scale);
  }
  return { num, den };
}

function computeOverallScore(scores) {
  if (!scores || typeof scores !== "object" || Array.isArray(scores)) {
    throw new Error("scores must be an object");
  }
  // Exact rational sum scaled by 100 (weights sum to 100), rounded half-up.
  let totalNum = 0n;
  let totalDen = 100n;
  for (const [dim, weight] of WEIGHTS) {
    const val = scores[dim];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      throw new Error(`missing or non-numeric score '${dim}'`);
    }
    if (val < 0 || val > 100) {
      throw new Error(`score '${dim}' must be finite and between 0 and 100`);
    }
    const frac = decimalToFraction(val);
    const termNum = frac.num * BigInt(weight);
    const termDen = frac.den * 100n;
    totalNum = totalNum * termDen + termNum * totalDen;
    totalDen *= termDen;
  }
  const rounded = (totalNum * 2n + totalDen) / (totalDen * 2n);
  return Number(rounded);
}

function verdictBand(score) {
  for (const [floor, label] of BANDS) {
    if (score >= floor) return label;
  }
  return "Poor Fit";
}

function parseTimestampMs(value) {
  if (typeof value !== "string") return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value.trim())) return null;
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) ? ms : null;
}

function formatUtcTimestamp(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function listCandidates(statePath, trackerPath, opts = {}) {
  const { seen } = loadStateStrict(statePath);
  const { rows } = readCsvObjects(trackerPath);
  const excluded = exactTrackerPairs(rows);
  const priorMap = latestByCompany(rows);
  const focus = opts.focus ? String(opts.focus).toLowerCase() : null;
  const limit = opts.limit ?? DEFAULT_LIMIT;

  const selected = [];
  let excludedByTracker = 0;

  for (const [key, entry] of Object.entries(seen)) {
    const status = entry.status;
    if (opts.all) {
      if (status === "skipped") continue;
    } else if (status !== "new" && status !== "unreachable") {
      continue;
    }
    const pair = `${normalizeText(entry.company)}\0${normalizeText(entry.title)}`;
    if (excluded.has(pair)) {
      excludedByTracker++;
      continue;
    }
    if (focus) {
      const hay = [
        entry.title ?? "",
        entry.company ?? "",
        ...(Array.isArray(entry.strengths) ? entry.strengths : []),
        ...(Array.isArray(entry.gaps) ? entry.gaps : []),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(focus)) continue;
    }
    const row = {
      key,
      title: entry.title ?? null,
      company: entry.company ?? null,
      url: entry.url ?? null,
      portal: entry.portal ?? null,
      deadline: entry.deadline ?? null,
      posted_date: entry.posted_date ?? null,
      employment_type: entry.employment_type ?? null,
    };
    const prior = priorMap.get(companyKey(entry.company));
    if (prior) row.prior_outcome = prior;
    selected.push(row);
  }

  const fitOrder = { high: 0, medium: 1, low: 2 };
  selected.sort((a, b) => {
    const fa = fitOrder[String(seen[a.key].fit)] ?? 3;
    const fb = fitOrder[String(seen[b.key].fit)] ?? 3;
    return fa - fb;
  });
  const eligible = selected.length;
  const sliced = limit > 0 ? selected.slice(0, limit) : selected;

  return {
    eligible,
    selected: sliced,
    deferred: Math.max(0, eligible - sliced.length),
    excluded_by_tracker: excludedByTracker,
    total_entries: Object.keys(seen).length,
  };
}

function sweepDeadlines(statePath, opts = {}) {
  const { doc, seen } = loadStateStrict(statePath);
  const today = parseIsoDate(opts.today) ?? todayIso();
  const exclude = new Set(
    String(opts.exclude ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean)
  );

  const expired = [];
  const closingSoon = [];
  const unparseable = [];
  let checked = 0;

  for (const [key, entry] of Object.entries(seen)) {
    if (entry.status !== "ranked" || exclude.has(key)) continue;
    checked++;
    const raw = entry.deadline;
    if (raw === undefined || raw === null || raw === "") continue;
    const parsed = parseIsoDate(raw);
    if (!parsed) {
      unparseable.push({ key, portal: entry.portal ?? null, deadline: raw });
      continue;
    }
    const delta = daysBetweenIso(today, parsed);
    const row = {
      key,
      title: entry.title ?? null,
      company: entry.company ?? null,
      url: entry.url ?? null,
      deadline: raw,
    };
    if (delta < 0) expired.push(row);
    else if (delta <= URGENT_DAYS) closingSoon.push(row);
  }

  if (opts.write && expired.length > 0) {
    for (const row of expired) {
      seen[row.key].status = "expired";
    }
    writeJsonAtomic(statePath, doc);
  }
  closingSoon.sort((a, b) => a.deadline.localeCompare(b.deadline));
  return {
    swept: checked,
    newly_expired: expired,
    closing_soon: closingSoon,
    unparseable_deadlines: unparseable,
    written: Boolean(opts.write && expired.length > 0),
  };
}

function clearRetryFields(entry) {
  for (const f of [...RETRY_FIELDS, "expired_reason"]) delete entry[f];
}

function applyResults(statePath, trackerPath, results, opts = {}) {
  const { doc, seen } = loadStateStrict(statePath);
  const today = parseIsoDate(opts.today) ?? todayIso();
  const nowMs = opts.nowMs ?? Date.now();
  if (!Array.isArray(results)) {
    throw new Error("results file must be a JSON array of scoring objects");
  }

  let priorMap = new Map();
  let warning = null;
  try {
    priorMap = latestByCompany(readCsvObjects(trackerPath).rows);
  } catch {
    warning = `warning: ${trackerPath} is not valid UTF-8 - prior_outcome markers skipped`;
  }

  const attachPrior = (row, entry) => {
    const prior = priorMap.get(companyKey(entry.company));
    if (prior) row.prior_outcome = prior;
    return row;
  };

  const rows = [];
  const expired = [];
  const unreachable = [];
  const gaveUp = [];
  const errors = [];

  for (const result of results) {
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      errors.push({ key: null, error: "result is not an object" });
      continue;
    }
    const key = result.key;
    if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(seen, key)) {
      errors.push({ key: key ?? null, error: "no such key in seen-jobs.json" });
      continue;
    }
    const entry = seen[key];
    const status = result.status ?? "scored";
    if (!AGENT_STATUSES.has(status)) {
      errors.push({ key, error: `unknown status ${JSON.stringify(status)}` });
      continue;
    }

    if (status === "unreachable") {
      const storedDeadline = parseIsoDate(entry.deadline);
      if (storedDeadline && daysBetweenIso(today, storedDeadline) < 0) {
        entry.status = "expired";
        clearRetryFields(entry);
        expired.push({ key, title: entry.title ?? null, company: entry.company ?? null, url: entry.url ?? null });
        continue;
      }
      const prevAttempts = Number.isInteger(entry.fetch_attempts) ? entry.fetch_attempts : 0;
      const attempts = prevAttempts + 1;
      const firstMs = parseTimestampMs(entry.first_unreachable) ?? nowMs;
      const errText = String(result.fetch_error ?? "").replace(/\s+/g, " ").trim().slice(0, FETCH_ERROR_MAX);
      entry.fetch_attempts = attempts;
      entry.first_unreachable = formatUtcTimestamp(firstMs);
      if (errText) entry.last_fetch_error = errText;
      const row = attachPrior(
        {
          key,
          title: entry.title ?? null,
          company: entry.company ?? null,
          url: entry.url ?? null,
          fetch_attempts: attempts,
          last_fetch_error: entry.last_fetch_error ?? null,
        },
        entry
      );
      if (attempts >= UNREACHABLE_MAX_ATTEMPTS && nowMs - firstMs >= UNREACHABLE_MIN_MS) {
        entry.status = "expired";
        entry.expired_reason = "unreachable";
        gaveUp.push(row);
      } else {
        entry.status = "unreachable";
        unreachable.push(row);
      }
      continue;
    }

    if (status === "expired") {
      entry.status = "expired";
      clearRetryFields(entry);
      expired.push({ key, title: entry.title ?? null, company: entry.company ?? null, url: entry.url ?? null });
      continue;
    }

    let score;
    try {
      score = computeOverallScore(result.scores ?? {});
    } catch (err) {
      errors.push({ key, error: err.message });
      continue;
    }
    const badGate = ["location_verdict", "language_gate"].find(
      (f) => result[f] && !GATE_VERDICTS.has(result[f])
    );
    if (badGate) {
      errors.push({ key, error: `unknown ${badGate} ${JSON.stringify(result[badGate])}` });
      continue;
    }

    const effectiveDeadline = parseIsoDate(result.deadline || entry.deadline);
    if (effectiveDeadline && daysBetweenIso(today, effectiveDeadline) < 0) {
      entry.status = "expired";
      clearRetryFields(entry);
      if (result.deadline) entry.deadline = result.deadline;
      expired.push({ key, title: entry.title ?? null, company: entry.company ?? null, url: entry.url ?? null });
      continue;
    }

    const legacyLoc = entryLocationVerdict(entry);
    if (["PASS", "FAIL", "FLAG"].includes(entry.location)) delete entry.location;
    clearRetryFields(entry);

    entry.status = "ranked";
    entry.rank_score = score;
    entry.rank_verdict = verdictBand(score);
    entry.rank_date = today;
    entry.location_verdict = result.location_verdict || legacyLoc || "PASS";
    entry.language_gate = result.language_gate || "PASS";
    if (entry.language_gate === "PASS") delete entry.language_note;
    else entry.language_note = result.language_note ?? null;
    if (result.deadline) entry.deadline = result.deadline;

    for (const field of ["strengths", "gaps"]) {
      if (Array.isArray(result[field])) {
        entry[field] = result[field].slice(0, 3).map((b) => String(b));
      }
    }

    if (typeof result.guard === "string" && result.guard.trim()) {
      let text = result.guard.trim();
      text = text.replace(/^(?:posting_guard|posting-guard):\s*/i, "");
      entry.guard = text.toLowerCase().startsWith("clean") ? "clean" : text.slice(0, FETCH_ERROR_MAX);
    } else {
      delete entry.guard;
    }

    const daysLeft = effectiveDeadline ? daysBetweenIso(today, effectiveDeadline) : null;
    rows.push(
      attachPrior(
        {
          key,
          title: entry.title ?? null,
          company: entry.company ?? null,
          location: entry.location ?? null,
          url: entry.url ?? null,
          score,
          verdict: entry.rank_verdict,
          location_verdict: entry.location_verdict,
          language_gate: entry.language_gate,
          language_note: entry.language_note ?? null,
          deadline: entry.deadline ?? null,
          posted_date: entry.posted_date ?? null,
          employment_type: entry.employment_type ?? null,
          urgent: daysLeft !== null && daysLeft >= 0 && daysLeft <= URGENT_DAYS,
          strengths: entry.strengths ?? [],
          gaps: entry.gaps ?? [],
          guard: entry.guard ?? null,
        },
        entry
      )
    );
  }

  if (!opts.dryRun) {
    writeJsonAtomic(statePath, doc);
  }
  rows.sort((a, b) => (b.score - a.score) || (Number(b.urgent) - Number(a.urgent)));
  const isVetoed = (r) => r.location_verdict === "FAIL" || r.language_gate === "FAIL";
  return {
    warning,
    output: {
      ranked: rows.filter((r) => !isVetoed(r)),
      vetoed: rows.filter(isVetoed),
      expired,
      unreachable,
      gave_up: gaveUp,
      errors,
      written: !opts.dryRun,
    },
  };
}

function parseCliArgs(argv) {
  const cmd = argv[0];
  const opts = {
    cmd,
    root: process.cwd(),
    state: null,
    tracker: null,
    today: todayIso(),
    nowMs: Date.now(),
    all: false,
    focus: null,
    limit: DEFAULT_LIMIT,
    write: false,
    exclude: "",
    results: null,
    dryRun: false,
  };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") opts.root = argv[++i];
    else if (arg === "--state") opts.state = argv[++i];
    else if (arg === "--tracker") opts.tracker = argv[++i];
    else if (arg === "--today") opts.today = argv[++i];
    else if (arg === "--now") {
      const parsed = Date.parse(argv[++i]);
      if (!Number.isFinite(parsed)) throw new Error("invalid --now ISO timestamp");
      opts.nowMs = parsed;
    } else if (arg === "--all") opts.all = true;
    else if (arg === "--focus") opts.focus = argv[++i];
    else if (arg === "--limit") opts.limit = Number(argv[++i]);
    else if (arg === "--write") opts.write = true;
    else if (arg === "--exclude") opts.exclude = argv[++i] ?? "";
    else if (arg === "--results") opts.results = argv[++i];
    else if (arg === "--dry-run") opts.dryRun = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

function main(argv = process.argv.slice(2)) {
  if (!argv.length || !["candidates", "sweep", "apply"].includes(argv[0])) {
    console.error("usage: node rank-state.js <candidates|sweep|apply> [options]");
    return 2;
  }
  try {
    const opts = parseCliArgs(argv);
    const paths = workspacePaths(opts.root);
    const statePath = opts.state ? path.resolve(opts.state) : paths.seenJobs;
    const trackerPath = opts.tracker ? path.resolve(opts.tracker) : paths.trackerCsv;

    if (opts.cmd === "candidates") {
      console.log(JSON.stringify(listCandidates(statePath, trackerPath, opts), null, 2));
      return 0;
    }
    if (opts.cmd === "sweep") {
      console.log(JSON.stringify(sweepDeadlines(statePath, opts), null, 2));
      return 0;
    }
    if (!opts.results) throw new Error("apply needs --results");
    let raw = readJsonFile(path.resolve(opts.results));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) raw = raw.results ?? [];
    const { warning, output } = applyResults(statePath, trackerPath, raw, opts);
    if (warning) console.error(warning);
    console.log(JSON.stringify(output, null, 2));
    return output.errors.length > 0 ? 1 : 0;
  } catch (err) {
    console.error(`rank-state: ${err.message}`);
    return 1;
  }
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  WEIGHTS,
  BANDS,
  computeOverallScore,
  verdictBand,
  companyKey,
  listCandidates,
  sweepDeadlines,
  applyResults,
};
