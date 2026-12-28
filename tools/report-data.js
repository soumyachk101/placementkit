#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:path, ./lib/fs-utils (TRACKER_FIELDS, folderName, parseCsvRows, todayIso, workspacePaths)
 * [OUTPUT]: exports STAGES, STATUS_ORDER, CLOSED_STATUSES, when, stagesSection, timeline, load
 * [POS]: single source of truth for tracker aggregation consumed by html-report.js and search-stats.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  TRACKER_FIELDS,
  folderName,
  parseCsvRows,
  todayIso,
  workspacePaths,
} = require("./lib/fs-utils");

const STATUS_BUCKET = {
  drafted: "Drafted",
  applied: "Active",
  interview: "Interview",
  offer: "Offer",
  hired: "Hired",
};
const CLOSED_STATUSES = new Set([
  "rejected",
  "no_response",
  "no response",
  "offer_declined",
  "offer declined",
  "withdrawn",
]);
const REJECTED_STATUSES = new Set(["rejected", "no_response", "no response"]);
const FINAL_STATUSES = new Set([...CLOSED_STATUSES, "hired"]);
const STATUS_ORDER = ["Drafted", "Active", "Interview", "Offer", "Hired", "Rejected/Closed"];
const STAGES = [
  "Application screen",
  "Recruiter screen",
  "Technical round",
  "Case or presentation",
  "Final round",
  "Offer",
  "Hired",
];
const STATUS_STAGE = {
  interview: 1,
  offer: 5,
  offer_declined: 5,
  "offer declined": 5,
  hired: 6,
};
// First match wins so "Technical interview" lands on stage 2 instead of stage 1.
const TICK_STAGE = [
  [5, /offer/i],
  [4, /final/i],
  [3, /case|assessment|presentation/i],
  [2, /technical/i],
  [1, /phone|screen|recruiter|interview/i],
];
const STAGE_INTERVIEW = 1;
const STAGE_OFFER = 5;
const STAGE_HIRED = 6;
const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?$/;
const CHECKBOX_RE = /- \[( |x|X)\] (.+)/g;
const STAGES_HEADING_RE = /^## Interview stages reached[^\n]*\n([\s\S]*?)(?=^## |$)/m;
const UTF8_FATAL = new TextDecoder("utf-8", { fatal: true });

function readUtf8Strict(filePath) {
  const raw = fs.readFileSync(filePath);
  try {
    return UTF8_FATAL.decode(raw);
  } catch {
    throw new Error(`${filePath} is not valid UTF-8 text - re-save it as UTF-8`);
  }
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function when(value, today = todayIso()) {
  const trimmed = String(value ?? "").trim();
  const match = DATE_RE.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) : 1;
  const day = match[3] ? Number(match[3]) : 1;
  const ms = Date.UTC(year, month - 1, day);
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }

  const todayParsed = DATE_RE.exec(String(today).trim());
  const todayMs = todayParsed
    ? Date.UTC(Number(todayParsed[1]), Number(todayParsed[2] || 1) - 1, Number(todayParsed[3] || 1))
    : Date.now();
  const minMs = Date.UTC(1970, 0, 1);
  if (ms < minMs || ms > todayMs + 366 * DAY_MS) return null;

  return {
    iso: `${year}-${pad2(month)}-${pad2(day)}`,
    year,
    month,
    day,
    ms,
    precision: match[3] ? "day" : match[2] ? "month" : "year",
  };
}

function stagesSection(text) {
  const match = STAGES_HEADING_RE.exec(String(text ?? ""));
  return match ? match[1] : String(text ?? "");
}

function mondayUtcMs(ms) {
  const dt = new Date(ms);
  const weekday = (dt.getUTCDay() + 6) % 7; // Monday = 0 .. Sunday = 6
  return ms - weekday * DAY_MS;
}

function isoFromMs(ms) {
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function timeline(sentRows, today = todayIso()) {
  const parsed = sentRows.map((row) => when(row.date, today)).filter(Boolean);
  if (parsed.length === 0) return { unit: "week", buckets: [] };

  let first = parsed[0];
  let last = parsed[0];
  for (const item of parsed) {
    if (item.ms < first.ms) first = item;
    if (item.ms > last.ms) last = item;
  }

  const todayInfo = when(today, today);
  const endMs = todayInfo && todayInfo.ms > last.ms ? todayInfo.ms : last.ms;
  const allFullDates = parsed.every((item) => item.precision === "day");

  if (allFullDates && (endMs - first.ms) / DAY_MS < 12 * 7) {
    const startMs = mondayUtcMs(first.ms);
    const totalWeeks = Math.floor((endMs - startMs) / (7 * DAY_MS)) + 1;
    const buckets = [];
    for (let i = 0; i < totalWeeks; i++) {
      const wkMs = startMs + i * 7 * DAY_MS;
      const wkEndMs = wkMs + 7 * DAY_MS;
      const count = parsed.filter((p) => p.ms >= wkMs && p.ms < wkEndMs).length;
      buckets.push({ iso: isoFromMs(wkMs), ms: wkMs, count });
    }
    return { unit: "week", buckets };
  }

  if (parsed.every((item) => item.precision !== "year")) {
    const startMonth = first.year * 12 + (first.month - 1);
    const endMonth = last.year * 12 + (last.month - 1);
    const buckets = [];
    for (let idx = startMonth; idx <= endMonth; idx++) {
      const year = Math.floor(idx / 12);
      const month = (idx % 12) + 1;
      const count = parsed.filter((p) => p.year === year && p.month === month).length;
      buckets.push({
        iso: `${year}-${pad2(month)}-01`,
        ms: Date.UTC(year, month - 1, 1),
        count,
      });
    }
    return { unit: "month", buckets };
  }

  const buckets = [];
  for (let year = first.year; year <= last.year; year++) {
    const count = parsed.filter((p) => p.year === year).length;
    buckets.push({
      iso: `${year}-01-01`,
      ms: Date.UTC(year, 0, 1),
      count,
    });
  }
  return { unit: "year", buckets };
}

function readArchives(applicationsDir) {
  const archives = new Map();
  if (!fs.existsSync(applicationsDir)) return archives;

  const entries = fs
    .readdirSync(applicationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const dirName of entries) {
    const dirPath = path.join(applicationsDir, dirName);
    const outcomePath = path.join(dirPath, "outcome.md");
    const content = fs.existsSync(outcomePath) ? readUtf8Strict(outcomePath) : "";
    const key = folderName(dirName, "");
    if (!archives.has(key)) archives.set(key, { dir: dirPath, ticks: [] });
    const record = archives.get(key);
    const section = stagesSection(content);
    CHECKBOX_RE.lastIndex = 0;
    let match;
    while ((match = CHECKBOX_RE.exec(section)) !== null) {
      record.ticks.push({ checked: match[1].toLowerCase() === "x", label: match[2].trim() });
    }
  }
  return archives;
}

function highestTickStage(ticks) {
  let maxStage = 0;
  for (const tick of ticks) {
    if (!tick.checked) continue;
    const hit = TICK_STAGE.find(([, re]) => re.test(tick.label));
    if (hit && hit[0] > maxStage) maxStage = hit[0];
  }
  return maxStage;
}

function incrementCount(map, key) {
  map.set(key, (map.get(key) || 0) + 1);
}

function sortCountMap(map) {
  return [...map.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
}

function load(root = ".", todayOverride = null) {
  const paths = workspacePaths(root);
  const trackerPath = paths.trackerCsv;
  if (!fs.existsSync(trackerPath) || !fs.statSync(trackerPath).isFile()) {
    throw new Error(`${trackerPath} not found - create it with your first application`);
  }

  const text = readUtf8Strict(trackerPath);
  const matrix = parseCsvRows(text);
  const header = matrix.length > 0 ? matrix[0].map((h) => String(h ?? "").trim().toLowerCase()) : [];
  const headerSet = new Set(header);
  if (!headerSet.has("company") || !headerSet.has("role") || !headerSet.has("status")) {
    throw new Error(
      `${trackerPath} must contain company, role, and status columns as comma-separated UTF-8 CSV`
    );
  }

  const rows = [];
  for (let i = 1; i < matrix.length; i++) {
    const cols = matrix[i];
    const row = Object.create(null);
    for (const field of TRACKER_FIELDS) row[field] = "";
    for (let j = 0; j < header.length; j++) {
      if (header[j]) row[header[j]] = cols[j] ?? "";
    }
    const hasContent = TRACKER_FIELDS.some((field) => String(row[field] ?? "").trim() !== "");
    if (hasContent) rows.push(row);
  }

  const today = todayOverride || todayIso();
  const unknown = new Set();
  const archives = readArchives(paths.applicationsDir);

  const counts = Object.create(null);
  for (const label of STATUS_ORDER) counts[label] = 0;

  for (const row of rows) {
    const rawStatus = String(row.status ?? "").trim().toLowerCase();
    let bucket;
    if (Object.prototype.hasOwnProperty.call(STATUS_BUCKET, rawStatus)) {
      bucket = STATUS_BUCKET[rawStatus];
    } else {
      if (!CLOSED_STATUSES.has(rawStatus)) unknown.add(rawStatus);
      bucket = "Rejected/Closed";
    }
    row._bucket = bucket;
    counts[bucket] += 1;

    const archiveKey = folderName(row.company, row.role);
    const matched = archiveKey && archives.has(archiveKey) ? archiveKey : null;
    row._archiveKey = matched;
    const statusStage = Object.prototype.hasOwnProperty.call(STATUS_STAGE, rawStatus)
      ? STATUS_STAGE[rawStatus]
      : 0;
    const tickStage = matched ? highestTickStage(archives.get(matched).ticks) : 0;
    row._stage = Math.max(statusStage, tickStage);
  }

  const sent = rows.filter((row) => row._bucket !== "Drafted");
  const sectorMap = new Map();
  const channelMap = new Map();
  for (const row of sent) {
    incrementCount(sectorMap, String(row.sector ?? "").trim() || "Unspecified");
    incrementCount(channelMap, String(row.channel ?? "").trim() || "other");
  }

  const funnel = [
    { label: "Applied", count: sent.length },
    { label: "Interview", count: sent.filter((r) => r._stage >= STAGE_INTERVIEW).length },
    { label: "Offer", count: sent.filter((r) => r._stage >= STAGE_OFFER).length },
    { label: "Hired", count: sent.filter((r) => r._stage >= STAGE_HIRED).length },
  ];

  let rejected = 0;
  let finalCount = 0;
  for (const row of rows) {
    const status = String(row.status ?? "").trim().toLowerCase();
    if (REJECTED_STATUSES.has(status)) rejected += 1;
    if (FINAL_STATUSES.has(status)) finalCount += 1;
  }

  const rejectionRate = finalCount > 0 ? `${Math.round((rejected / finalCount) * 100)}%` : "n/a";
  const progressRate =
    funnel[0].count > 0 ? `${Math.round((funnel[1].count / funnel[0].count) * 100)}%` : "n/a";

  return {
    today,
    trackerPath,
    rows,
    sent,
    counts,
    sector: sortCountMap(sectorMap),
    channel: sortCountMap(channelMap),
    timeline: timeline(sent, today),
    funnel,
    rejected,
    final: finalCount,
    rejectionRate,
    progressRate,
    unknown,
    archives,
  };
}

module.exports = {
  STATUS_ORDER,
  CLOSED_STATUSES,
  REJECTED_STATUSES,
  STAGES,
  STAGE_INTERVIEW,
  STAGE_OFFER,
  STAGE_HIRED,
  when,
  stagesSection,
  timeline,
  load,
};
