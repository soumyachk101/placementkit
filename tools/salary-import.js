#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:path, ./lib/fs-utils (parseCsvRows, stripBom, workspacePaths, writeJsonAtomic), ./lib/xlsx-reader (isOle2Buffer, isXlsxBuffer, readXlsx)
 * [OUTPUT]: exports CSV/TSV/XLSX parsing, delimiter detection, numeric parsing, column pairing, row/sheet import, and CLI runner
 * [POS]: zero-dependency importer converting CSV/TSV/XLSX salary exports into job-search/salary-data.json
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  parseCsvRows,
  stripBom,
  workspacePaths,
  writeJsonAtomic,
} = require("./lib/fs-utils");
const { isOle2Buffer, isXlsxBuffer, readXlsx } = require("./lib/xlsx-reader");

const COMPANY_PATTERNS = new Set([
  "company",
  "employer",
  "firma",
  "virksomhed",
  "arbejdsgiver",
]);
const CITY_PATTERNS = new Set([
  "city",
  "location",
  "town",
  "kommune",
  "lokation",
  "sted",
  "by",
]);
const COUNT_PATTERNS = new Set([
  "count",
  "number",
  "n",
  "employees",
  "headcount",
  "antal",
  "medarbejdere",
]);
const INDEX_PATTERNS = new Set([
  "index",
  "idx",
  "salary",
  "median",
  "average",
  "pay",
  "indeks",
  "løn",
  "gennemsnit",
]);
const COMPOUND_PATTERNS = new Set([
  "firma",
  "antal",
  "indeks",
  "løn",
  "gennemsnit",
  "medarbejdere",
]);
const ID_PATTERNS = new Set(["id", "personnummer"]);
const DEFAULT_CATEGORY = "all_employees";
const HEADER_SCAN_LIMIT = 10;
const DECIMAL_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const AMBIGUOUS_COMMA_RE = /^[+-]?\d+,\d{3}$/;
const AMBIGUOUS_DOT_RE = /^[+-]?\d+\.\d{3}$/;
const UTF8_FATAL = new TextDecoder("utf-8", { fatal: true });

function parseDelimitedRows(text, delimiter = ",") {
  if (delimiter === ",") return parseCsvRows(text);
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
    } else if (ch === delimiter) {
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

function detectDelimiter(text, filePath = "", explicit = null) {
  if (explicit !== null && explicit !== undefined && explicit !== "auto") {
    const key = String(explicit).toLowerCase();
    if (key === "comma") return ",";
    if (key === "tab" || key === "\\t") return "\t";
    if (key === "semicolon") return ";";
    if (explicit.length === 1) return explicit;
    throw new Error(`Invalid delimiter '${explicit}'; expected comma, tab, semicolon, or one character`);
  }

  const ext = path.extname(String(filePath)).toLowerCase();
  if (ext === ".tsv" || ext === ".tab") return "\t";

  const sample = stripBom(String(text ?? ""))
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(0, 10);
  if (sample.length === 0) return ",";

  const candidates = [",", "\t", ";"];
  let bestDelim = ",";
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sample.map((line) => {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') i++;
          else inQuotes = !inQuotes;
        } else if (!inQuotes && ch === delim) {
          count++;
        }
      }
      return count;
    });
    const maxCount = Math.max(...counts);
    if (maxCount === 0) continue;
    const consistent = counts.filter((c) => c === maxCount).length;
    const score = maxCount * 10 + consistent;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }

  return bestDelim;
}

function parseNumericCell(value) {
  if (typeof value === "boolean") throw new Error("not numeric");
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("salary values must be finite");
    return value;
  }
  if (typeof value !== "string") throw new Error("not numeric");

  // Strip regular, narrow no-break, and thin grouping spaces.
  let text = value.replace(/\s+/gu, "");
  if (!text) throw new Error("not numeric");

  const hasComma = text.includes(",");
  const hasDot = text.includes(".");
  if (hasComma && hasDot) {
    if (text.lastIndexOf(",") > text.lastIndexOf(".")) {
      text = text.replace(/\./g, "").replace(",", ".");
    } else {
      text = text.replace(/,/g, "");
    }
  } else if (hasComma) {
    if (AMBIGUOUS_COMMA_RE.test(text)) {
      throw new Error("ambiguous comma separator");
    }
    text = text.replace(",", ".");
  } else if (hasDot) {
    if (AMBIGUOUS_DOT_RE.test(text)) {
      throw new Error("ambiguous dot separator");
    }
  }

  if (!DECIMAL_RE.test(text)) throw new Error("not numeric");
  const num = Number(text);
  if (!Number.isFinite(num)) throw new Error("salary values must be finite");
  return num;
}

function splitCombinedCompanyCity(value) {
  if (typeof value !== "string" || !value.includes(",")) {
    return { company: value, city: "" };
  }
  const idx = value.lastIndexOf(",");
  const company = value.slice(0, idx).trim();
  const city = value.slice(idx + 1).trim();
  if (company && city) return { company, city };
  return { company: value, city: "" };
}

function tokenizeHeader(header) {
  return new Set(String(header ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
}

function headerMatches(header, patterns) {
  const lower = String(header ?? "").toLowerCase().trim();
  const tokens = tokenizeHeader(lower);
  for (const p of patterns) {
    if (tokens.has(p)) return true;
    if (COMPOUND_PATTERNS.has(p) && lower.includes(p)) return true;
  }
  return false;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripTypePatterns(header, patterns) {
  let name = String(header ?? "").toLowerCase();
  for (const p of patterns) {
    const tokenRe = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(p)}(?![\\p{L}\\p{N}])`, "gu");
    name = name.replace(tokenRe, "");
    if (COMPOUND_PATTERNS.has(p)) {
      name = name.split(p).join("");
    }
  }
  return name.replace(/^[\s_-]+|[\s_-]+$/g, "");
}

function detectColumnType(header) {
  if (headerMatches(header, COUNT_PATTERNS)) return "count";
  if (headerMatches(header, INDEX_PATTERNS)) return "index";
  return null;
}

function findHeaderRow(rows) {
  const limit = Math.min(rows.length, HEADER_SCAN_LIMIT);
  for (let r = 0; r < limit; r++) {
    const cells = rows[r].map((c) => String(c ?? "").trim());
    const companyIdxs = new Set();
    const otherIdxs = new Set();
    cells.forEach((cell, idx) => {
      if (!cell) return;
      if (headerMatches(cell, COMPANY_PATTERNS)) companyIdxs.add(idx);
      if (
        headerMatches(cell, CITY_PATTERNS) ||
        headerMatches(cell, COUNT_PATTERNS) ||
        headerMatches(cell, INDEX_PATTERNS)
      ) {
        otherIdxs.add(idx);
      }
    });
    if (companyIdxs.size === 0) continue;
    for (const idx of otherIdxs) {
      if (!companyIdxs.has(idx)) return { headerIdx: r, corroborated: true };
    }
  }

  for (let r = 0; r < limit; r++) {
    const hasCompany = rows[r].some((c) => {
      const text = String(c ?? "").trim();
      return text && headerMatches(text, COMPANY_PATTERNS);
    });
    if (hasCompany) return { headerIdx: r, corroborated: false };
  }
  return { headerIdx: -1, corroborated: false };
}

function pickMetadataColumn(headers, patterns, skipIdx = -1) {
  const usable = [];
  for (let i = 0; i < headers.length; i++) {
    if (i !== skipIdx && headers[i]) usable.push(i);
  }
  const exact = usable.find((i) => patterns.has(headers[i].toLowerCase().trim()));
  if (exact !== undefined) return exact;
  const candidates = usable.filter((i) => headerMatches(headers[i], patterns));
  const plain = candidates.find((i) => detectColumnType(headers[i]) === null);
  if (plain !== undefined) return plain;
  return candidates.length > 0 ? candidates[0] : -1;
}

function slugHeader(header) {
  return header.toLowerCase().replace(/\s+/g, "_");
}

function buildCategories(headers, companyCol, cityCol) {
  const countCols = [];
  const indexCols = [];
  const untypedCols = [];

  for (let i = 0; i < headers.length; i++) {
    const h = headers[i];
    if (i === companyCol || i === cityCol || !h) continue;
    if (headerMatches(h, ID_PATTERNS)) continue;
    const type = detectColumnType(h);
    if (type === "count") {
      countCols.push({ idx: i, header: h, cat: stripTypePatterns(h, COUNT_PATTERNS) });
    } else if (type === "index") {
      indexCols.push({ idx: i, header: h, cat: stripTypePatterns(h, INDEX_PATTERNS) });
    } else {
      untypedCols.push({ idx: i, header: h });
    }
  }

  const categories = [];
  const usedCounts = new Set();
  const usedIndexes = new Set();

  countCols.forEach((cCol, ci) => {
    const matchIdx = indexCols.findIndex((iCol, ii) => !usedIndexes.has(ii) && iCol.cat === cCol.cat);
    if (matchIdx === -1) return;
    const name = (cCol.cat || DEFAULT_CATEGORY).replace(/[\s-]+/g, "_");
    categories.push({ name, countCol: cCol.idx, indexCol: indexCols[matchIdx].idx });
    usedCounts.add(ci);
    usedIndexes.add(matchIdx);
  });

  countCols.forEach((cCol, ci) => {
    if (!usedCounts.has(ci)) {
      categories.push({ name: slugHeader(cCol.header), valueCol: cCol.idx, field: "count" });
    }
  });
  indexCols.forEach((iCol, ii) => {
    if (!usedIndexes.has(ii)) {
      categories.push({ name: slugHeader(iCol.header), valueCol: iCol.idx, field: "index" });
    }
  });
  for (const uCol of untypedCols) {
    categories.push({ name: slugHeader(uCol.header), valueCol: uCol.idx, field: "index" });
  }
  return categories;
}

function tryParseCell(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  try {
    return parseNumericCell(String(raw));
  } catch {
    return null;
  }
}

function parseRowsToCompanies(rows) {
  const warnings = [];
  const { headerIdx, corroborated } = findHeaderRow(rows);
  if (headerIdx === -1) {
    warnings.push("Could not find a header row containing a company column.");
    return { companies: [], warnings };
  }

  const headers = rows[headerIdx].map((h) => String(h ?? "").replace(/\s+/g, " ").trim());
  const companyCol = pickMetadataColumn(headers, COMPANY_PATTERNS);
  if (companyCol === -1) {
    warnings.push("Could not find a company column in header row.");
    return { companies: [], warnings };
  }
  const cityCol = pickMetadataColumn(headers, CITY_PATTERNS, companyCol);
  const combinedNameAndCity = cityCol === -1 && headerMatches(headers[companyCol], CITY_PATTERNS);
  const categories = buildCategories(headers, companyCol, cityCol);

  if (categories.length === 0 && !corroborated) {
    warnings.push("Skipping input: no table header with salary columns detected.");
    return { companies: [], warnings };
  }
  if (categories.length === 0) {
    warnings.push("No salary data columns detected beside the company/city columns.");
  }

  const companies = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    let companyName = String(row[companyCol] ?? "").trim();
    if (!companyName) continue;
    let cityName = cityCol !== -1 ? String(row[cityCol] ?? "").trim() : "";
    if (combinedNameAndCity && !cityName) {
      const split = splitCombinedCompanyCity(companyName);
      companyName = split.company;
      cityName = split.city;
    }

    const entry = { company: companyName, city: cityName, categories: {} };
    for (const cat of categories) {
      if (cat.countCol !== undefined && cat.indexCol !== undefined) {
        const rawCount = tryParseCell(row[cat.countCol]);
        const countVal = rawCount === null ? null : Math.trunc(rawCount);
        const indexVal = tryParseCell(row[cat.indexCol]);
        if (countVal === null && indexVal === null) continue;
        entry.categories[cat.name] = { count: countVal, index: indexVal };
      } else {
        const val = tryParseCell(row[cat.valueCol]);
        if (val === null) continue;
        entry.categories[cat.name] = {
          [cat.field]: cat.field === "count" ? Math.trunc(val) : val,
        };
      }
    }
    companies.push(entry);
  }

  return { companies, warnings };
}

function parseSheetsToCompanies(sheets) {
  const companies = [];
  const warnings = [];
  const multi = sheets.length > 1;
  for (const sheet of sheets) {
    const hasContent = sheet.rows.some((row) => row.some((cell) => String(cell ?? "").trim() !== ""));
    if (!hasContent) continue;
    const result = parseRowsToCompanies(sheet.rows);
    for (const entry of result.companies) companies.push(entry);
    for (const warning of result.warnings) {
      warnings.push(multi ? `[${sheet.name}] ${warning}` : warning);
    }
  }
  return { companies, warnings };
}

function buildDataset(companies, { source, baseline = 100, baselineDesc = null }) {
  if (!Number.isFinite(baseline)) {
    throw new Error("--baseline must be a finite number");
  }
  return {
    metadata: {
      source,
      index_baseline: baseline,
      index_label: "Index",
      baseline_description: baselineDesc || `Index ${baseline} = baseline`,
    },
    companies,
  };
}

function parseArgs(argv) {
  const opts = {
    input: null,
    output: null,
    source: null,
    baseline: 100,
    baselineDesc: null,
    delimiter: "auto",
    root: process.cwd(),
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (
      arg === "--output" ||
      arg === "--source" ||
      arg === "--baseline" ||
      arg === "--baseline-desc" ||
      arg === "--delimiter" ||
      arg === "--root"
    ) {
      if (i + 1 >= argv.length) throw new Error(`${arg} requires a value`);
      const val = argv[++i];
      if (arg === "--baseline") {
        if (!DECIMAL_RE.test(val.trim())) throw new Error("--baseline must be a finite number");
        const num = Number(val.trim());
        if (!Number.isFinite(num)) throw new Error("--baseline must be a finite number");
        opts.baseline = num;
      } else if (arg === "--baseline-desc") {
        opts.baselineDesc = val;
      } else {
        opts[arg.slice(2)] = val;
      }
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (opts.input === null) {
      opts.input = arg;
    } else {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }
  }
  return opts;
}

function usageText() {
  return [
    "Usage: node tools/salary-import.js <input.csv|tsv|xlsx> [options]",
    "",
    "Options:",
    "  --output <path>       Output JSON path (default: <root>/job-search/salary-data.json)",
    "  --source <name>       Dataset source label",
    "  --baseline <num>      Baseline number for comparisons (default: 100)",
    "  --baseline-desc <txt> Description of baseline meaning",
    "  --delimiter <d>       auto, comma, tab, semicolon, or single character",
    "  --root <dir>          Workspace root directory",
    "  --help                Show this message",
  ].join("\n");
}

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n${usageText()}\n`);
    return 1;
  }

  if (opts.help) {
    process.stdout.write(`${usageText()}\n`);
    return 0;
  }
  if (!opts.input) {
    process.stderr.write(`${usageText()}\n`);
    return 1;
  }

  const inputPath = path.resolve(opts.input);
  if (!fs.existsSync(inputPath) || !fs.statSync(inputPath).isFile()) {
    process.stderr.write(`Error: File not found: ${inputPath}\n`);
    return 1;
  }

  const rawBytes = fs.readFileSync(inputPath);
  const ext = path.extname(inputPath).toLowerCase();
  let companies;
  let warnings;

  if (ext === ".xlsx" || ext === ".xls" || isXlsxBuffer(rawBytes) || isOle2Buffer(rawBytes)) {
    try {
      const { sheets } = readXlsx(rawBytes);
      ({ companies, warnings } = parseSheetsToCompanies(sheets));
    } catch (err) {
      process.stderr.write(`Error: ${err.message}\n`);
      return 1;
    }
  } else {
    let text;
    try {
      text = UTF8_FATAL.decode(rawBytes);
    } catch {
      process.stderr.write(`Error: ${inputPath} is not valid UTF-8 text.\n`);
      return 1;
    }

    let delimiter;
    try {
      delimiter = detectDelimiter(text, inputPath, opts.delimiter);
    } catch (err) {
      process.stderr.write(`Error: ${err.message}\n`);
      return 1;
    }

    const rows = parseDelimitedRows(text, delimiter);
    ({ companies, warnings } = parseRowsToCompanies(rows));
  }

  for (const warning of warnings) {
    process.stderr.write(`Warning: ${warning}\n`);
  }

  if (companies.length === 0) {
    process.stderr.write("Error: No company salary rows could be parsed.\n");
    return 1;
  }

  const outputPath = opts.output
    ? path.resolve(opts.output)
    : workspacePaths(opts.root).salaryData;
  const source = opts.source || path.basename(inputPath, path.extname(inputPath));
  const dataset = buildDataset(companies, {
    source,
    baseline: opts.baseline,
    baselineDesc: opts.baselineDesc,
  });

  writeJsonAtomic(outputPath, dataset);
  process.stdout.write(`Wrote ${companies.length} company entries to ${outputPath}\n`);
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  parseDelimitedRows,
  detectDelimiter,
  parseNumericCell,
  splitCombinedCompanyCity,
  headerMatches,
  stripTypePatterns,
  detectColumnType,
  parseRowsToCompanies,
  parseSheetsToCompanies,
  buildDataset,
  main,
};
