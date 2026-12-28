#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:path, ./lib/fs-utils (stripBom, workspacePaths)
 * [OUTPUT]: exports validation, normalization, fuzzy matching, formatting, and CLI runner for salary benchmarks
 * [POS]: read-only query and validation tool for user-provided job-search/salary-data.json
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { stripBom, workspacePaths } = require("./lib/fs-utils");

const SPELLING_FOLD = [
  ["ø", "o"],
  ["æ", "ae"],
  ["å", "aa"],
  ["ö", "o"],
  ["ä", "ae"],
  ["ü", "u"],
  ["þ", "th"],
  ["ð", "d"],
  ["ß", "ss"],
  ["œ", "oe"],
  ["ł", "l"],
  ["đ", "d"],
];

// Multi-word legal designations run before single tokens so "Pvt Ltd" clears together.
const STRIP_PATTERNS = [
  /,\s*.*$/u,
  /\([^)]*\)/gu,
  /(?<![\p{L}\p{N}])(?:private\s+limited|public\s+limited|pvt\.?\s*ltd\.?|pty\.?\s*ltd\.?|co\.?,?\s*ltd\.?|a\.m\.b\.a\.?)(?![\p{L}\p{N}])/gu,
  /(?<![\p{L}\p{N}])(?:a\/s|i\/s|p\/s|k\/s|aps|ivs|amba|asa|ab|oyj|oy|gmbh|ug|ohg|kg|ag|se|bv|b\.v\.?|nv|n\.v\.?|plc|llp|llc|l\.l\.c\.?|lp|inc\.?|corp\.?|corporation|ltd\.?|limited|s\.a\.s\.?|sas|s\.a\.r\.l\.?|sarl|s\.a\.?|sa|s\.l\.?|sl|s\.r\.l\.?|srl|s\.p\.a\.?|spa|pc|co\.?|company)(?![\p{L}\p{N}])/gu,
  /(?<![\p{L}\p{N}])(?:danmark|denmark|scandinavia|nordic|holdings?|group)(?![\p{L}\p{N}])/gu,
];

const MIN_MATCH_SCORE = 30;
const UTF8_FATAL = new TextDecoder("utf-8", { fatal: true });

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function collectValidationIssues(data) {
  const errors = [];
  const warnings = [];

  if (!isPlainObject(data)) {
    errors.push("top-level JSON value must be an object");
    return { errors, warnings };
  }

  if (hasOwn(data, "metadata") && data.metadata !== null) {
    if (!isPlainObject(data.metadata)) {
      errors.push("'metadata' must be an object when provided");
    } else {
      if (hasOwn(data.metadata, "index_baseline") && !isFiniteNumber(data.metadata.index_baseline)) {
        errors.push("'metadata.index_baseline' must be a finite number");
      }
      if (hasOwn(data.metadata, "index_label") && typeof data.metadata.index_label !== "string") {
        errors.push("'metadata.index_label' must be a string");
      }
    }
  }

  if (!Array.isArray(data.companies)) {
    errors.push("'companies' must be a list");
    return { errors, warnings };
  }

  const seen = new Map();
  data.companies.forEach((entry, idx) => {
    const pos = idx + 1;
    if (!isPlainObject(entry)) {
      errors.push(`companies[${pos}] must be an object`);
      return;
    }

    if (typeof entry.company !== "string" || !entry.company.trim()) {
      errors.push(`companies[${pos}].company must be a non-empty string`);
    } else {
      const key = entry.company.trim().toLowerCase();
      if (seen.has(key)) {
        warnings.push(
          `Duplicate company name '${entry.company}' (companies[${seen.get(key)}] and companies[${pos}])`
        );
      } else {
        seen.set(key, pos);
      }
    }

    if (hasOwn(entry, "city") && entry.city !== null && typeof entry.city !== "string") {
      errors.push(`companies[${pos}].city must be a string when provided`);
    }

    if (!hasOwn(entry, "categories") || entry.categories === null) {
      return;
    }
    if (!isPlainObject(entry.categories)) {
      errors.push(`companies[${pos}].categories must be an object when provided`);
      return;
    }

    for (const [label, cat] of Object.entries(entry.categories)) {
      if (!isPlainObject(cat)) {
        errors.push(
          `companies[${pos}].categories.${label} must be an object with 'count' and/or 'index'`
        );
        continue;
      }
      if (hasOwn(cat, "count") && cat.count !== null && !isFiniteNumber(cat.count)) {
        errors.push(
          `companies[${pos}].categories.${label}.count must be a finite number`
        );
      }
      if (
        hasOwn(cat, "index") &&
        cat.index !== null &&
        !isFiniteNumber(cat.index) &&
        typeof cat.index !== "string"
      ) {
        errors.push(
          `companies[${pos}].categories.${label}.index must be a finite number or string`
        );
      }
    }
  });

  return { errors, warnings };
}

function validateData(data) {
  const { errors } = collectValidationIssues(data);
  if (errors.length > 0) {
    const err = new Error(`invalid salary-data.json: ${errors[0]}`);
    err.code = "INVALID_SALARY_DATA";
    throw err;
  }
  return data;
}

function readRawData(dataPath) {
  if (!fs.existsSync(dataPath)) {
    const err = new Error(`salary data file not found: ${dataPath}`);
    err.code = "MISSING_SALARY_DATA";
    throw err;
  }
  const raw = fs.readFileSync(dataPath);
  let text;
  try {
    text = stripBom(UTF8_FATAL.decode(raw));
  } catch {
    const err = new Error(`invalid salary-data.json: file is not valid UTF-8`);
    err.code = "INVALID_SALARY_DATA";
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch (parseErr) {
    const err = new Error(`invalid salary-data.json: invalid JSON (${parseErr.message})`);
    err.code = "INVALID_SALARY_DATA";
    throw err;
  }
}

function stripLegalNoise(input) {
  let text = String(input ?? "").normalize("NFC").toLowerCase().trim();
  for (const pattern of STRIP_PATTERNS) {
    text = text.replace(pattern, " ");
  }
  return text;
}

function normalizeName(input) {
  const stripped = stripLegalNoise(input);
  let out = "";
  for (const ch of stripped) {
    if (/[\p{L}\p{N}\p{M}]/u.test(ch)) out += ch;
  }
  return out;
}

function foldAscii(input) {
  let text = String(input ?? "").toLowerCase();
  // Fold Nordic/German letters before NFKD so å->aa and ä->ae are preserved.
  for (const [src, dst] of SPELLING_FOLD) {
    if (text.includes(src)) text = text.split(src).join(dst);
  }
  return text.normalize("NFKD").replace(/\p{M}/gu, "");
}

function extractCoreWords(input) {
  const stripped = stripLegalNoise(input);
  let spaced = "";
  for (const ch of stripped) {
    spaced += /[\p{L}\p{N}\p{M}]/u.test(ch) ? ch : " ";
  }
  return spaced.split(/\s+/).filter((word) => word.length > 1);
}

function hasOverlap(setA, setB) {
  for (const item of setA) {
    if (setB.has(item)) return true;
  }
  return false;
}

function overlapCount(setA, setB) {
  let count = 0;
  for (const item of setA) {
    if (setB.has(item)) count++;
  }
  return count;
}

function scorePrepared(qNorm, qFold, qWords, qWordsFold, entryName) {
  const nNorm = normalizeName(entryName);
  if (!qNorm || !nNorm) return 0;
  if (qNorm === nNorm) return 100;

  let nWords = null;
  const getNWords = () => {
    if (nWords === null) nWords = new Set(extractCoreWords(entryName));
    return nWords;
  };

  if (nNorm.includes(qNorm)) {
    const ratio = qNorm.length / nNorm.length;
    if (qNorm.length > 4 || ratio >= 0.5 || hasOverlap(qWords, getNWords())) {
      return 80 + Math.trunc(ratio * 10);
    }
  }
  if (qNorm.includes(nNorm)) {
    const ratio = nNorm.length / qNorm.length;
    if (nNorm.length > 4 || ratio >= 0.5) {
      return 80 + Math.trunc(ratio * 10);
    }
  }

  const nFold = foldAscii(nNorm);
  if (qFold === nFold) return 85;

  const getNFoldWords = () => new Set([...getNWords()].map(foldAscii));
  if (nFold.includes(qFold) || qFold.includes(nFold)) {
    const shorter = Math.min(qFold.length, nFold.length);
    const longer = Math.max(qFold.length, nFold.length);
    if (shorter > 4 || shorter / longer >= 0.5 || hasOverlap(qWordsFold, getNFoldWords())) {
      return 75;
    }
  }

  const words = getNWords();
  if (qWords.size === 0 || words.size === 0) return 0;

  let matches = overlapCount(qWords, words);
  if (matches === 0) {
    matches = overlapCount(qWordsFold, getNFoldWords());
  }
  if (matches === 0) return 0;
  if (qWords.size === 1) return 70;
  return Math.trunc(30 + (matches / qWords.size) * 40);
}

function matchScore(query, entryName) {
  const qNorm = normalizeName(query);
  const qFold = foldAscii(qNorm);
  const qWords = new Set(extractCoreWords(query));
  const qWordsFold = new Set([...qWords].map(foldAscii));
  return scorePrepared(qNorm, qFold, qWords, qWordsFold, entryName);
}

function searchCompany(data, query, city = null) {
  const companies = Array.isArray(data?.companies) ? data.companies : [];
  const qNorm = normalizeName(query);
  const qFold = foldAscii(qNorm);
  const qWords = new Set(extractCoreWords(query));
  const qWordsFold = new Set([...qWords].map(foldAscii));
  const cityLower = city ? String(city).toLowerCase() : "";
  const cityFold = city ? foldAscii(cityLower) : "";

  const scored = [];
  for (const entry of companies) {
    if (cityLower) {
      const entryCity = String(entry.city ?? "").toLowerCase();
      if (!entryCity.includes(cityLower) && !foldAscii(entryCity).includes(cityFold)) {
        continue;
      }
    }
    const score = scorePrepared(qNorm, qFold, qWords, qWordsFold, entry.company);
    if (score >= MIN_MATCH_SCORE) scored.push({ score, entry });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.entry.company.localeCompare(b.entry.company);
  });
  return scored.map((item) => item.entry);
}

function titleCaseLabel(raw) {
  return String(raw)
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatEntry(entry, metadata) {
  const meta = isPlainObject(metadata) ? metadata : {};
  const lines = ["", "=".repeat(60), `  ${entry.company}`];
  if (entry.city) lines.push(`  Location: ${entry.city}`);
  lines.push("=".repeat(60));

  let categories = isPlainObject(entry.categories) ? { ...entry.categories } : {};
  if (Object.keys(categories).length === 0) {
    for (const [key, value] of Object.entries(entry)) {
      if (key === "company" || key === "city" || key === "categories") continue;
      if (isPlainObject(value)) categories[key] = value;
    }
  }

  const catKeys = Object.keys(categories);
  if (catKeys.length > 0) {
    const indexLabel = typeof meta.index_label === "string" ? meta.index_label : "Index";
    const baseline = isFiniteNumber(meta.index_baseline) ? meta.index_baseline : 100;
    lines.push(
      `  ${"Category".padEnd(22)} ${"Count".padStart(6)} ${indexLabel.padStart(8)}  ${"vs Baseline".padStart(11)}`
    );
    lines.push(`  ${"-".repeat(51)}`);

    let suppressed = false;
    for (const label of catKeys) {
      const cat = categories[label];
      if (!isPlainObject(cat)) continue;
      const hasCount = cat.count !== null && cat.count !== undefined;
      const hasIndexKey = hasOwn(cat, "index");
      const hasIndex = cat.index !== null && cat.index !== undefined;
      if (!hasCount && !hasIndex) continue;
      const displayLabel = titleCaseLabel(label);
      const countStr = hasCount ? String(cat.count) : "-";
      let indexStr = "-";
      let diffStr = "";

      if (isFiniteNumber(cat.index)) {
        indexStr = cat.index.toFixed(1);
        if (baseline !== 0) {
          const diffPct = ((cat.index - baseline) / baseline) * 100;
          diffStr = `${diffPct >= 0 ? "+" : ""}${diffPct.toFixed(1)}%`;
        }
      } else if (hasIndex) {
        indexStr = String(cat.index);
      } else if (hasIndexKey) {
        indexStr = "N/A*";
        suppressed = true;
      }

      lines.push(
        `  ${displayLabel.padEnd(22)} ${countStr.padStart(6)} ${indexStr.padStart(8)}  ${diffStr.padStart(11)}`
      );
    }

    lines.push("");
    if (suppressed) {
      lines.push("  * N/A = Too few employees to publish (privacy)");
    }
    if (meta.baseline_description) {
      lines.push(`  ${meta.baseline_description}`);
    } else {
      lines.push(`  ${indexLabel} ${baseline} = baseline`);
    }
    return lines.join("\n");
  }

  for (const [key, value] of Object.entries(entry)) {
    if (key === "company" || key === "city" || key === "categories") continue;
    lines.push(`  ${titleCaseLabel(key)}: ${value}`);
  }
  return lines.join("\n");
}

function formatValidationReport(errors, warnings) {
  if (errors.length === 0 && warnings.length === 0) {
    return { text: "OK - no issues found.", exitCode: 0 };
  }
  const lines = [`Found ${errors.length + warnings.length} issue(s):`];
  if (errors.length > 0) {
    lines.push("  Errors:");
    errors.forEach((msg, i) => lines.push(`    [${i + 1}] ${msg}`));
  }
  if (warnings.length > 0) {
    lines.push("  Warnings:");
    warnings.forEach((msg, i) => lines.push(`    [${i + 1}] ${msg}`));
  }
  if (errors.length > 0) {
    lines.push("");
    lines.push("Fix the errors above, then re-run --validate.");
    return { text: lines.join("\n"), exitCode: 1 };
  }
  return { text: lines.join("\n"), exitCode: 0 };
}

function parseArgs(argv) {
  const opts = {
    company: null,
    city: null,
    json: false,
    listAll: false,
    validate: false,
    data: null,
    root: process.cwd(),
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--list-all") {
      opts.listAll = true;
    } else if (arg === "--validate") {
      opts.validate = true;
    } else if (arg === "--city" || arg === "--data" || arg === "--root") {
      if (i + 1 >= argv.length) throw new Error(`${arg} requires a value`);
      opts[arg.slice(2)] = argv[++i];
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (opts.company === null) {
      opts.company = arg;
    } else {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }
  }
  return opts;
}

function usageText() {
  return [
    "Usage: node tools/salary-lookup.js [company] [options]",
    "",
    "Options:",
    "  --city <name>    Filter matches by city",
    "  --json           Emit matching entries as JSON",
    "  --list-all       List every company in the dataset",
    "  --validate       Validate the salary JSON file and exit",
    "  --data <path>    Path to salary JSON (default: <root>/job-search/salary-data.json)",
    "  --root <dir>     Workspace root directory",
    "  --help           Show this message",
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

  const dataPath = opts.data ? path.resolve(opts.data) : workspacePaths(opts.root).salaryData;

  let rawData;
  try {
    rawData = readRawData(dataPath);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    if (err.code === "MISSING_SALARY_DATA") {
      process.stderr.write("Generate one with: node tools/salary-import.js <input.csv|tsv>\n");
    }
    return 1;
  }

  if (opts.validate) {
    const { errors, warnings } = collectValidationIssues(rawData);
    const report = formatValidationReport(errors, warnings);
    process.stdout.write(`Validating ${path.basename(dataPath)} ...\n\n${report.text}\n`);
    return report.exitCode;
  }

  let data;
  try {
    data = validateData(rawData);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    return 1;
  }

  if (opts.listAll) {
    for (const entry of data.companies) {
      const citySuffix = entry.city ? ` (${entry.city})` : "";
      process.stdout.write(`${entry.company}${citySuffix}\n`);
    }
    return 0;
  }

  if (!opts.company) {
    process.stdout.write(`${usageText()}\n`);
    return 1;
  }

  const results = searchCompany(data, opts.company, opts.city);
  if (results.length === 0) {
    process.stdout.write(`No results found for '${opts.company}'\n`);
    if (opts.city) process.stdout.write(`  (filtered by city: ${opts.city})\n`);
    process.stdout.write("Try a shorter name or omit legal suffixes (Inc, LLC, Ltd, A/S, GmbH).\n");
    return 1;
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
  } else {
    process.stdout.write(`\nFound ${results.length} match(es) for '${opts.company}':\n`);
    for (const entry of results) {
      process.stdout.write(`${formatEntry(entry, data.metadata)}\n`);
    }
    process.stdout.write("\n");
  }
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  collectValidationIssues,
  validateData,
  readRawData,
  normalizeName,
  foldAscii,
  extractCoreWords,
  matchScore,
  searchCompany,
  formatEntry,
  formatValidationReport,
  main,
};
