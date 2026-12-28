#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:path, ./lib/fs-utils
 * [OUTPUT]: exports planSync, markSynced, getStatus; CLI for plan, mark-synced, and status
 * [POS]: provider-neutral one-way pipeline upsert planner merging job-search/seen-jobs.json and job-search/applications.csv
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  folderName,
  normalizeText,
  parseIsoDate,
  readCsvObjects,
  readJsonFile,
  todayIso,
  workspacePaths,
  writeJsonAtomic,
} = require("./lib/fs-utils");

const STATE_FILENAME = "pipeline-sync-state.json";
const DEFAULT_MIN_SCORE = 60;

function stateFilePath(rootDir) {
  return path.join(workspacePaths(rootDir).jobSearch, STATE_FILENAME);
}

function defaultState() {
  return { destination: null, last_sync: null, target_id: null };
}

function loadState(rootDir) {
  const filePath = stateFilePath(rootDir);
  if (!fs.existsSync(filePath)) {
    return { exists: false, path: filePath, state: defaultState() };
  }
  const raw = readJsonFile(filePath);
  return {
    exists: true,
    path: filePath,
    state: {
      destination: typeof raw?.destination === "string" && raw.destination.trim() ? raw.destination.trim() : null,
      last_sync: parseIsoDate(raw?.last_sync) ?? null,
      target_id: typeof raw?.target_id === "string" && raw.target_id.trim() ? raw.target_id.trim() : null,
    },
  };
}

function normalizeStatus(raw) {
  return String(raw ?? "").trim().toLowerCase().replace(/\s+/g, "_");
}

function safeFilenameOnly(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  // Strip any local directory prefix (POSIX or Windows) so only the filename ever leaves the machine.
  const base = path.win32.basename(raw);
  return base && base !== "." && base !== ".." ? base : null;
}

function cleanHttpUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return raw;
    }
  } catch {
    return null;
  }
  return null;
}

function loadSeenEntries(seenPath) {
  if (!fs.existsSync(seenPath)) return { exists: false, entries: [] };
  const doc = readJsonFile(seenPath);
  const seen =
    doc && typeof doc === "object" && !Array.isArray(doc) && "seen" in doc
      ? doc.seen
      : doc;
  if (!seen || typeof seen !== "object" || Array.isArray(seen)) {
    throw new Error(`${seenPath}: expected an object of job entries`);
  }
  const entries = [];
  for (const [key, entry] of Object.entries(seen)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    entries.push({ key, entry });
  }
  return { exists: true, entries };
}

function pairKey(company, roleOrTitle) {
  const c = normalizeText(company);
  const r = normalizeText(roleOrTitle);
  if (!c && !r) return null;
  return `${c}\0${r}`;
}

function nonEmpty(value) {
  const text = String(value ?? "").trim();
  return text || null;
}

function buildProperties(item) {
  return {
    key: item.key,
    name: item.name,
    company: item.company,
    title: item.title,
    score: item.score,
    verdict: item.verdict,
    status: item.status,
    fit: item.fit,
    deadline: item.deadline,
    first_seen: item.first_seen,
    ranked: item.ranked,
    applied_on: item.applied_on,
    channel: item.channel,
    cv_file: item.cv_file,
    cover_letter_file: item.cover_letter_file,
    url: item.url,
  };
}

function buildSyncSet(paths, opts) {
  const minScore = opts.minScore ?? DEFAULT_MIN_SCORE;
  if (typeof minScore !== "number" || !Number.isFinite(minScore)) {
    throw new Error("minScore must be a finite number");
  }
  const includeAll = Boolean(opts.all);

  const { exists: seenExists, entries: seenEntries } = loadSeenEntries(paths.seenJobs);
  const trackerExists = fs.existsSync(paths.trackerCsv);
  const { rows: trackerRows } = trackerExists ? readCsvObjects(paths.trackerCsv) : { rows: [] };

  const seenByPair = new Map();
  for (const item of seenEntries) {
    const pk = pairKey(item.entry.company, item.entry.title);
    if (!pk) continue;
    const prev = seenByPair.get(pk);
    // Prefer ranked entry over expired/other when duplicate company+title entries exist.
    if (!prev || (prev.entry.status !== "ranked" && item.entry.status === "ranked")) {
      seenByPair.set(pk, item);
    }
  }

  const matchedSeenKeys = new Set();
  const items = [];

  for (const row of trackerRows) {
    const company = nonEmpty(row.company);
    const title = nonEmpty(row.role);
    if (!company && !title) continue;

    const pk = pairKey(company, title);
    const seenMatch = pk ? seenByPair.get(pk) ?? null : null;
    if (seenMatch) matchedSeenKeys.add(seenMatch.key);

    const entry = seenMatch?.entry ?? null;
    const status = normalizeStatus(row.status);
    // Tracker deadline wins over seen-jobs deadline; never min()/max()-reconcile.
    const deadline = nonEmpty(row.deadline) ?? nonEmpty(entry?.deadline) ?? null;
    const score =
      entry && entry.rank_score !== null && entry.rank_score !== undefined && Number.isFinite(Number(entry.rank_score))
        ? Number(entry.rank_score)
        : null;
    const key = seenMatch?.key ?? folderName(company ?? "", title ?? "");
    const name = title && company ? `${title} — ${company}` : title || company || key;

    items.push({
      key,
      name,
      company,
      title,
      score,
      verdict: nonEmpty(entry?.rank_verdict),
      status,
      fit: nonEmpty(entry?.fit),
      deadline,
      first_seen: nonEmpty(entry?.first_seen),
      ranked: nonEmpty(entry?.rank_date),
      applied_on: status === "drafted" ? null : nonEmpty(row.date),
      channel: nonEmpty(row.channel),
      cv_file: safeFilenameOnly(row.cv_file),
      cover_letter_file: safeFilenameOnly(row.cover_letter_file),
      url: cleanHttpUrl(entry?.url) ?? cleanHttpUrl(row.source),
      expired_only: false,
      in_tracker: true,
      in_seen: Boolean(seenMatch),
    });
  }

  let rankedBelowThreshold = 0;
  for (const { key, entry } of seenEntries) {
    if (matchedSeenKeys.has(key)) continue;
    const rawStatus = normalizeStatus(entry.status);
    const score =
      entry.rank_score !== null && entry.rank_score !== undefined && Number.isFinite(Number(entry.rank_score))
        ? Number(entry.rank_score)
        : null;
    const company = nonEmpty(entry.company);
    const title = nonEmpty(entry.title);
    const name = title && company ? `${title} — ${company}` : title || company || key;

    if (rawStatus === "ranked") {
      if (!includeAll && (score === null || score < minScore)) {
        rankedBelowThreshold += 1;
        continue;
      }
      items.push({
        key,
        name,
        company,
        title,
        score,
        verdict: nonEmpty(entry.rank_verdict),
        status: "ranked",
        fit: nonEmpty(entry.fit),
        deadline: nonEmpty(entry.deadline),
        first_seen: nonEmpty(entry.first_seen),
        ranked: nonEmpty(entry.rank_date),
        applied_on: null,
        channel: null,
        cv_file: null,
        cover_letter_file: null,
        url: cleanHttpUrl(entry.url),
        expired_only: false,
        in_tracker: false,
        in_seen: true,
      });
    } else if (rawStatus === "expired") {
      items.push({
        key,
        name,
        company,
        title,
        score,
        verdict: nonEmpty(entry.rank_verdict),
        status: "expired",
        fit: nonEmpty(entry.fit),
        deadline: nonEmpty(entry.deadline),
        first_seen: nonEmpty(entry.first_seen),
        ranked: nonEmpty(entry.rank_date),
        applied_on: null,
        channel: null,
        cv_file: null,
        cover_letter_file: null,
        url: cleanHttpUrl(entry.url),
        expired_only: true,
        in_tracker: false,
        in_seen: true,
      });
    }
  }

  return {
    seenExists,
    trackerExists,
    rankedBelowThreshold,
    items,
  };
}

function getStatus(rootDir = process.cwd()) {
  const paths = workspacePaths(rootDir);
  const { exists, path: statePath, state } = loadState(rootDir);
  return {
    state_exists: exists,
    state_path: statePath,
    destination: state.destination,
    last_sync: state.last_sync,
    target_id: state.target_id,
    seen_jobs_exists: fs.existsSync(paths.seenJobs),
    tracker_exists: fs.existsSync(paths.trackerCsv),
  };
}

function markSynced(rootDir = process.cwd(), info = {}) {
  const { state: prev, path: statePath } = loadState(rootDir);
  const next = {
    destination:
      info.destination !== undefined
        ? nonEmpty(info.destination)
        : prev.destination,
    last_sync: parseIsoDate(info.last_sync || info.today) ?? todayIso(),
    target_id:
      info.target_id !== undefined
        ? nonEmpty(info.target_id)
        : prev.target_id,
  };
  writeJsonAtomic(statePath, next);
  return next;
}

function planSync(rootDir = process.cwd(), opts = {}) {
  const paths = workspacePaths(rootDir);
  const minScore = opts.minScore ?? opts.min_score ?? DEFAULT_MIN_SCORE;
  const includeAll = Boolean(opts.all);
  const rebuild = Boolean(opts.rebuild);
  const remoteProvided = opts.remote !== undefined && opts.remote !== null;
  const remote = remoteProvided ? opts.remote : [];

  if (!Array.isArray(remote)) {
    throw new Error("remote must be an array of { page_id, key, url, status } objects");
  }

  const { state } = loadState(rootDir);
  const { rankedBelowThreshold, items } = buildSyncSet(paths, { minScore, all: includeAll });

  const summary = {
    total: items.length,
    create: 0,
    update_props: 0,
    rekey_by_url: 0,
    update_expired_only: 0,
    skip_expired_missing: 0,
    skip_ambiguous_url: 0,
  };

  if (items.length === 0) {
    const message =
      rankedBelowThreshold > 0
        ? `Nothing to sync - ${rankedBelowThreshold} ranked job(s) scored below ${minScore}; pass --min-score or --all`
        : "Nothing to sync - run portal search and ranking first";
    return {
      empty: true,
      remote_provided: remoteProvided,
      should_create_destination: false,
      message,
      min_score: minScore,
      all: includeAll,
      rebuild,
      state,
      summary,
      items: [],
      actions: [],
    };
  }

  const allExpiredOnly = items.every((item) => item.expired_only);
  const syncKeys = new Set(items.map((item) => item.key));

  // Ignore remote rows with empty/missing key (manually added user rows remain untouched).
  const byKey = new Map();
  const byUrl = new Map();
  for (const row of remote) {
    if (!row || typeof row !== "object") continue;
    const key = typeof row.key === "string" ? row.key.trim() : "";
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(row);

    const url = typeof row.url === "string" && row.url.trim() ? row.url : null;
    if (url) {
      if (!byUrl.has(url)) byUrl.set(url, []);
      byUrl.get(url).push(row);
    }
  }

  const actions = [];
  for (const item of items) {
    const props = buildProperties(item);
    const keyMatches = byKey.get(item.key) ?? [];

    if (keyMatches.length === 1) {
      const target = keyMatches[0];
      if (item.expired_only) {
        summary.update_expired_only += 1;
        actions.push({
          action: "update_expired_only",
          page_id: target.page_id ?? null,
          key: item.key,
          expired_only: true,
          write_body: false,
          updates: { status: "expired" },
        });
      } else {
        summary.update_props += 1;
        actions.push({
          action: "update_props",
          page_id: target.page_id ?? null,
          key: item.key,
          expired_only: false,
          write_body: rebuild,
          updates: props,
        });
      }
      continue;
    }

    if (keyMatches.length > 1) {
      summary.skip_ambiguous_url += 1;
      actions.push({
        action: "skip_ambiguous_url",
        reason: "ambiguous_key",
        key: item.key,
        url: item.url,
        matching_keys: keyMatches.map((m) => m.key),
        matching_page_ids: keyMatches.map((m) => m.page_id ?? null),
      });
      continue;
    }

    // No match on key -> exact URL fallback against keyed remote rows only.
    const urlMatches = item.url ? (byUrl.get(item.url) ?? []) : [];
    if (urlMatches.length > 1) {
      summary.skip_ambiguous_url += 1;
      actions.push({
        action: "skip_ambiguous_url",
        reason: "multiple_url_matches",
        key: item.key,
        url: item.url,
        matching_keys: urlMatches.map((m) => m.key),
        matching_page_ids: urlMatches.map((m) => m.page_id ?? null),
      });
      continue;
    }

    if (urlMatches.length === 1) {
      const target = urlMatches[0];
      if (target.key !== item.key && syncKeys.has(target.key)) {
        summary.skip_ambiguous_url += 1;
        actions.push({
          action: "skip_ambiguous_url",
          reason: "key_claimed_by_other_item",
          key: item.key,
          url: item.url,
          matching_keys: [target.key],
          matching_page_ids: [target.page_id ?? null],
        });
        continue;
      }
      summary.rekey_by_url += 1;
      actions.push({
        action: "rekey_by_url",
        page_id: target.page_id ?? null,
        old_key: target.key,
        key: item.key,
        url: item.url,
        expired_only: item.expired_only,
        write_body: item.expired_only ? false : rebuild,
        updates: item.expired_only
          ? { key: item.key, status: "expired" }
          : props,
      });
      continue;
    }

    if (item.expired_only) {
      summary.skip_expired_missing += 1;
      actions.push({
        action: "skip_expired_missing",
        key: item.key,
        url: item.url,
        expired_only: true,
        write_body: false,
      });
      continue;
    }

    summary.create += 1;
    actions.push({
      action: "create",
      key: item.key,
      expired_only: false,
      write_body: true,
      properties: props,
    });
  }

  return {
    empty: false,
    remote_provided: remoteProvided,
    should_create_destination: !state.target_id && !allExpiredOnly,
    min_score: minScore,
    all: includeAll,
    rebuild,
    state,
    summary,
    items,
    actions,
  };
}

function parseCliArgs(argv) {
  const cmd = argv[0];
  const opts = {
    cmd,
    root: process.cwd(),
    minScore: DEFAULT_MIN_SCORE,
    all: false,
    remote: null,
    rebuild: false,
    destination: undefined,
    targetId: undefined,
    today: todayIso(),
  };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") opts.root = argv[++i];
    else if (arg === "--min-score") {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val)) throw new Error("--min-score must be a finite number");
      opts.minScore = val;
    } else if (arg === "--all") opts.all = true;
    else if (arg === "--remote") opts.remote = argv[++i];
    else if (arg === "--rebuild") opts.rebuild = true;
    else if (arg === "--destination") opts.destination = argv[++i];
    else if (arg === "--target-id") opts.targetId = argv[++i];
    else if (arg === "--today") opts.today = argv[++i];
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

function main(argv = process.argv.slice(2)) {
  if (!argv.length || !["plan", "mark-synced", "status"].includes(argv[0])) {
    console.error(
      "usage: node pipeline-sync.js <plan|mark-synced|status> [--root <dir>] [--min-score <N>] [--all] [--remote <json>] [--rebuild] [--destination <name>] [--target-id <id>]"
    );
    return 2;
  }
  try {
    const opts = parseCliArgs(argv);
    if (opts.cmd === "status") {
      console.log(JSON.stringify(getStatus(opts.root), null, 2));
      return 0;
    }
    if (opts.cmd === "mark-synced") {
      const next = markSynced(opts.root, {
        destination: opts.destination,
        target_id: opts.targetId,
        last_sync: opts.today,
      });
      console.log(JSON.stringify(next, null, 2));
      return 0;
    }
    const remote = opts.remote ? readJsonFile(path.resolve(opts.remote)) : undefined;
    const plan = planSync(opts.root, {
      minScore: opts.minScore,
      all: opts.all,
      remote,
      rebuild: opts.rebuild,
    });
    console.log(JSON.stringify(plan, null, 2));
    return 0;
  } catch (err) {
    console.error(`pipeline-sync: ${err.message}`);
    return 1;
  }
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  planSync,
  markSynced,
  getStatus,
};
