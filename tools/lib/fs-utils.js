/**
 * [INPUT]: depends on node:fs, node:os, node:path
 * [OUTPUT]: provides atomic writes, UTF-8 JSON/CSV helpers, date parsing, subfolder naming, and safe path checks
 * [POS]: shared foundation imported by every CLI tool under tools/
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TRACKER_FIELDS = [
  "date",
  "company",
  "sector",
  "role",
  "role_type",
  "channel",
  "status",
  "contact_person",
  "fit_rating",
  "notes",
  "cv_file",
  "cover_letter_file",
  "source",
  "deadline",
];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function writeFileAtomic(targetPath, content) {
  const dir = path.dirname(path.resolve(targetPath));
  fs.mkdirSync(dir, { recursive: true });
  const base = path.basename(targetPath);
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, content, { encoding: "utf8" });
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure when rename never completed or already happened.
    }
    throw err;
  }
}

function readJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(raw);
}

function writeJsonAtomic(filePath, data) {
  writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function stripBom(text) {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

function normalizeText(value) {
  const folded = String(value ?? "").normalize("NFC").toLowerCase();
  let out = "";
  for (const ch of folded) {
    if (/[\p{L}\p{N}\p{M}+#]/u.test(ch)) {
      out += ch;
    }
  }
  return out;
}

function parseIsoDate(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!ISO_DATE_RE.test(trimmed)) return null;
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return trimmed;
}

function daysBetweenIso(fromIso, toIso) {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  if (!a || !b) return null;
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round(
    (Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000
  );
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function folderName(company, role) {
  const raw = `${company ?? ""} ${role ?? ""}`
    .normalize("NFC")
    .toLowerCase()
    .replace(/ /g, "_");
  let kept = "";
  for (const ch of raw) {
    if (/[\p{L}\p{N}]/u.test(ch) || ch === "_") kept += ch;
  }
  return kept.replace(/_+/g, "_").replace(/^_+|_+$/g, "");
}

function parseCsvRows(text) {
  const input = stripBom(String(text ?? ""));
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && input[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function readCsvObjects(filePath) {
  if (!fs.existsSync(filePath)) return { header: [], rows: [] };
  const raw = fs.readFileSync(filePath);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text;
  try {
    text = decoder.decode(raw);
  } catch {
    throw new Error(`${filePath} is not valid UTF-8 - re-save it as CSV UTF-8`);
  }
  const matrix = parseCsvRows(text);
  if (matrix.length === 0) return { header: [], rows: [] };
  const header = matrix[0].map((h) => h.trim().toLowerCase());
  const rows = [];
  for (let i = 1; i < matrix.length; i++) {
    const cols = matrix[i];
    if (cols.every((c) => !String(c ?? "").trim())) continue;
    const obj = {};
    for (let j = 0; j < header.length; j++) {
      obj[header[j]] = cols[j] ?? "";
    }
    rows.push(obj);
  }
  return { header, rows };
}

function sanitizeTrackerNote(text) {
  return String(text ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[",]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function workspacePaths(rootDir = process.cwd()) {
  const root = path.resolve(rootDir);
  const jobSearch = path.join(root, "job-search");
  return {
    root,
    jobSearch,
    seenJobs: path.join(jobSearch, "seen-jobs.json"),
    trackerCsv: path.join(jobSearch, "applications.csv"),
    trackerMd: path.join(jobSearch, "applications.md"),
    documents: path.join(jobSearch, "documents"),
    applicationsDir: path.join(jobSearch, "documents", "applications"),
    postingsDir: path.join(jobSearch, "documents", "postings"),
    salaryData: path.join(jobSearch, "salary-data.json"),
    reportsDir: path.join(jobSearch, "reports"),
  };
}

function resolveRealAncestor(targetPath) {
  let probe = path.resolve(targetPath);
  const suffix = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) return path.resolve(targetPath);
    suffix.unshift(path.basename(probe));
    probe = parent;
  }
  return path.join(fs.realpathSync(probe), ...suffix);
}

function isInsideDir(targetPath, baseDir) {
  if (!fs.existsSync(baseDir)) return false;
  const realBase = fs.realpathSync(baseDir);
  const realTarget = resolveRealAncestor(targetPath);
  const normBase = process.platform === "win32" ? realBase.toLowerCase() : realBase;
  const normTarget =
    process.platform === "win32" ? realTarget.toLowerCase() : realTarget;
  const rel = path.relative(normBase, normTarget);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function isInsideTempDir(targetPath) {
  const roots = [os.tmpdir()];
  if (process.platform !== "win32") roots.push("/tmp");
  return roots.some((dir) => isInsideDir(targetPath, dir));
}

function isHardLinked(filePath) {
  try {
    const stat = fs.lstatSync(filePath);
    return stat.isFile() && stat.nlink > 1;
  } catch {
    return false;
  }
}

function isSymlink(filePath) {
  try {
    return fs.lstatSync(filePath).isSymbolicLink();
  } catch {
    return false;
  }
}

module.exports = {
  TRACKER_FIELDS,
  writeFileAtomic,
  readJsonFile,
  writeJsonAtomic,
  stripBom,
  normalizeText,
  parseIsoDate,
  daysBetweenIso,
  todayIso,
  folderName,
  parseCsvRows,
  readCsvObjects,
  sanitizeTrackerNote,
  workspacePaths,
  resolveRealAncestor,
  isInsideDir,
  isInsideTempDir,
  isHardLinked,
  isSymlink,
};
