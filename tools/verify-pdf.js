#!/usr/bin/env node
/**
 * [INPUT]: depends on node:child_process, node:fs, node:path, and ./lib/fs-utils (isInsideDir, isSymlink, resolveRealAncestor, writeFileAtomic)
 * [OUTPUT]: exports ALLOWED_DUMP_DIRS, VerificationError, PopplerUnavailableError, checkDumpTarget, normalizeForComparison, parsePageCount, findNonAsciiDateRanges, extractTextLayer, verifyPdf, parseCliArgs, main; provides CLI for PDF page-count, text-layer, and ASCII date-range checks
 * [POS]: PDF verification gate under tools/, paired with verify-layout.js to validate generated CVs and cover letters before sending
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {
  isInsideDir,
  isSymlink,
  resolveRealAncestor,
  writeFileAtomic,
} = require("./lib/fs-utils");

const ALLOWED_DUMP_DIRS = [
  path.join("job-search", "cv"),
  path.join("job-search", "cover-letters"),
  "cv",
  "cover-letters",
];

const POPPLER_INSTALL_HINT =
  "Install poppler-utils (macOS: brew install poppler, " +
  "Debian/Ubuntu: apt install poppler-utils, Windows: choco install poppler)";

const TYPOGRAPHIC_SUBSTITUTIONS = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u2013": "-",
  "\u2014": "-",
  "\u00a0": " ",
};

const TYPOGRAPHIC_RE = /[\u2018\u2019\u201c\u201d\u2013\u2014\u00a0]/g;
const NON_ASCII_DASH_CHARS = "\u2010\u2011\u2012\u2013\u2014\u2015\u2212";
const NON_ASCII_DATE_RE = new RegExp(
  `(?<!\\d)(?:19|20)\\d{2}(?!\\d)[^\\S\\r\\n]*[${NON_ASCII_DASH_CHARS}]|` +
    `[${NON_ASCII_DASH_CHARS}][^\\S\\r\\n]*(?<!\\d)(?:19|20)\\d{2}(?!\\d)`,
  "g"
);
const TOKEN_BEFORE_RE = /(\S+)[^\S\r\n]*$/;
const TOKEN_AFTER_RE = /^[^\S\r\n]*(\S+)/;
const BARE_NUMBER_RE = /^\d+(?:[.,]\d+)*[kKmM%]?$/;
const BARE_YEAR_RE = /^(?:19|20)\d{2}$/;
const TWO_DIGIT_YEAR_RE = /^\d{2}$/;
const OUTER_PUNCT_RE = /^[.,;:!?()[\]{}"']+|[.,;:!?()[\]{}"']+$/g;
const LEADING_CURRENCY_RE = /^(\p{Sc})(.+)$/u;
const TRAILING_CURRENCY_RE = /^(.+)(\p{Sc})$/u;
const PAGE_COUNT_RE = /^Pages:\s+(\d+)\s*$/m;
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;

class VerificationError extends Error {
  constructor(message) {
    super(message);
    this.name = "VerificationError";
    this.exitCode = 1;
  }
}

class PopplerUnavailableError extends Error {
  constructor(command) {
    super(`required command '${command}' was not found. ${POPPLER_INSTALL_HINT}`);
    this.name = "PopplerUnavailableError";
    this.exitCode = 2;
  }
}

function isStrictSubpath(target, base) {
  const normBase = process.platform === "win32" ? base.toLowerCase() : base;
  const normTarget = process.platform === "win32" ? target.toLowerCase() : target;
  const rel = path.relative(normBase, normTarget);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function checkDumpTarget(targetPath, rootDir = process.cwd()) {
  if (typeof targetPath !== "string" || !targetPath.trim()) {
    return "must name a .txt file";
  }
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, targetPath);
  if (path.extname(resolvedTarget) !== ".txt") {
    return "must name a .txt file";
  }
  if (isSymlink(resolvedTarget)) {
    return "must not be a symlink";
  }
  const realRoot = resolveRealAncestor(resolvedRoot);
  const realTarget = resolveRealAncestor(resolvedTarget);
  const allowed = ALLOWED_DUMP_DIRS.some((relDir) => {
    const allowedDir = path.join(resolvedRoot, relDir);
    if (fs.existsSync(allowedDir)) {
      return isInsideDir(allowedDir, resolvedRoot) && isInsideDir(resolvedTarget, allowedDir);
    }
    const expectedBase = path.join(realRoot, relDir);
    return isStrictSubpath(realTarget, expectedBase);
  });
  if (!allowed) {
    return (
      "must be inside job-search/cv/, job-search/cover-letters/, " +
      "cv/, or cover-letters/ under root"
    );
  }
  return null;
}

function normalizeForComparison(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(TYPOGRAPHIC_RE, (ch) => TYPOGRAPHIC_SUBSTITUTIONS[ch])
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

function parsePageCount(pdfinfoOutput) {
  const match = PAGE_COUNT_RE.exec(String(pdfinfoOutput ?? ""));
  if (!match) {
    throw new VerificationError("pdfinfo output did not contain a page count");
  }
  return Number.parseInt(match[1], 10);
}

function stripOuterPunctuation(token) {
  return token.replace(OUTER_PUNCT_RE, "");
}

function parseBareNumber(token) {
  const core = stripOuterPunctuation(token);
  if (!BARE_NUMBER_RE.test(core)) return null;
  const numericBody = core.replace(/[kKmM%]$/, "");
  const groups = numericBody.split(/[.,]/);
  if (groups.length > 1 && groups.some((g) => BARE_YEAR_RE.test(g))) {
    return null;
  }
  return core;
}

function parseCurrencyAmount(token) {
  const core = stripOuterPunctuation(token);
  if (!core) return null;
  const lead = LEADING_CURRENCY_RE.exec(core);
  const trail = lead ? null : TRAILING_CURRENCY_RE.exec(core);
  const amount = lead ? lead[2] : trail ? trail[1] : null;
  if (amount === null) return null;
  return BARE_NUMBER_RE.test(amount) ? amount : null;
}

function isQuantityRange(line, dashIndex) {
  const before = TOKEN_BEFORE_RE.exec(line.slice(0, dashIndex));
  const after = TOKEN_AFTER_RE.exec(line.slice(dashIndex + 1));
  if (!before || !after) return false;

  const leftMoney = parseCurrencyAmount(before[1]);
  const rightMoney = parseCurrencyAmount(after[1]);
  const left = leftMoney ?? parseBareNumber(before[1]);
  const right = rightMoney ?? parseBareNumber(after[1]);

  if (leftMoney !== null || rightMoney !== null) {
    return left !== null && right !== null;
  }
  if (left === null || right === null) return false;
  if (BARE_YEAR_RE.test(left) && (BARE_YEAR_RE.test(right) || TWO_DIGIT_YEAR_RE.test(right))) {
    return false;
  }
  return true;
}

function formatCodePoint(ch) {
  return `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
}

function findNonAsciiDateRanges(rawText) {
  const text = String(rawText ?? "");
  const hits = [];
  NON_ASCII_DATE_RE.lastIndex = 0;

  let match;
  while ((match = NON_ASCII_DATE_RE.exec(text)) !== null) {
    let dash = "";
    let dashOffset = -1;
    for (let i = 0; i < match[0].length; i++) {
      if (NON_ASCII_DASH_CHARS.includes(match[0][i])) {
        dash = match[0][i];
        dashOffset = i;
        break;
      }
    }
    const lineStart = text.lastIndexOf("\n", match.index - 1) + 1;
    const rawLineEnd = text.indexOf("\n", match.index + match[0].length);
    const lineEnd = rawLineEnd === -1 ? text.length : rawLineEnd;
    const line = text.slice(lineStart, lineEnd);

    if (isQuantityRange(line, match.index + dashOffset - lineStart)) {
      continue;
    }
    hits.push({
      line: line.trim().split(/\s+/).filter(Boolean).join(" "),
      dash,
      codePoint: formatCodePoint(dash),
    });
  }
  return hits;
}

function runPoppler(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: MAX_BUFFER_BYTES,
    });
  } catch (err) {
    if (err && err.code === "ENOENT") {
      throw new PopplerUnavailableError(command);
    }
    const stderr = String(err?.stderr ?? "").trim();
    const stdout = String(err?.stdout ?? "").trim();
    const detail = stderr || stdout || err?.message || "command failed";
    throw new VerificationError(`${command} could not read the PDF: ${detail}`);
  }
}

function extractTextLayer(pdfPath, runner = runPoppler) {
  const text = runner("pdftotext", ["-layout", "-enc", "UTF-8", pdfPath, "-"]);
  const info = runner("pdfinfo", [pdfPath]);
  const pages = parsePageCount(info);
  return { text, pages, extractor: "pdftotext" };
}

function verifyPdf(pdfPath, options = {}) {
  const {
    expectedPages = null,
    minChars = 1,
    requiredText = [],
    dumpText = null,
    asciiDates = false,
    rootDir = process.cwd(),
    extractFn = extractTextLayer,
  } = options;

  const resolvedPdf = path.resolve(pdfPath);
  let isFile = false;
  try {
    isFile = fs.statSync(resolvedPdf).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) {
    throw new VerificationError(`PDF does not exist: ${pdfPath}`);
  }

  const { text, pages, extractor } = extractFn(resolvedPdf);

  // Persist the raw text layer before assertions so failed checks leave evidence for inspection.
  if (dumpText !== null && dumpText !== undefined) {
    const dumpPath = path.resolve(rootDir, dumpText);
    try {
      const payload = text.endsWith("\n") ? text : `${text}\n`;
      writeFileAtomic(dumpPath, payload);
    } catch (err) {
      throw new VerificationError(`could not write --dump-text to ${dumpPath}: ${err.message}`);
    }
  }

  if (expectedPages !== null && pages !== expectedPages) {
    throw new VerificationError(
      `expected ${expectedPages} page(s), found ${pages} (extractor: ${extractor})`
    );
  }

  const folded = normalizeForComparison(text);
  if (folded.length < minChars) {
    throw new VerificationError(
      `text layer has ${folded.length} character(s); expected at least ${minChars} ` +
        `(extractor: ${extractor})`
    );
  }

  for (const snippet of requiredText) {
    if (!folded.includes(normalizeForComparison(snippet))) {
      throw new VerificationError(
        `text layer is missing required text: ${JSON.stringify(snippet)} (extractor: ${extractor})`
      );
    }
  }

  if (asciiDates) {
    const hits = findNonAsciiDateRanges(text);
    if (hits.length > 0) {
      const summary = hits
        .map((hit) => `${hit.codePoint} in ${JSON.stringify(hit.line.slice(0, 80))}`)
        .join("; ");
      throw new VerificationError(
        `${hits.length} date range(s) joined by a non-ASCII dash; use a single ASCII hyphen '-' ` +
          `so ATS date parsers keep the full range: ${summary} (extractor: ${extractor})`
      );
    }
  }

  return { extractor, text, pages };
}

function parseStrictInt(value, flagName, minValue) {
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) {
    throw new Error(`${flagName} must be an integer >= ${minValue}`);
  }
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed < minValue) {
    throw new Error(`${flagName} must be an integer >= ${minValue}`);
  }
  return parsed;
}

function parseCliArgs(argv) {
  const opts = {
    pdf: null,
    expectedPages: null,
    minChars: 1,
    requiredText: [],
    dumpText: null,
    asciiDates: false,
    rootDir: process.cwd(),
  };

  const readValue = (args, index, flag) => {
    const raw = args[index];
    const eq = raw.indexOf("=");
    if (eq !== -1) {
      return { value: raw.slice(eq + 1), nextIndex: index };
    }
    if (index + 1 >= args.length) {
      throw new Error(`missing value for ${flag}`);
    }
    return { value: args[index + 1], nextIndex: index + 1 };
  };

  let positionalOnly = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!positionalOnly && arg === "--") {
      positionalOnly = true;
      continue;
    }
    if (!positionalOnly && (arg === "--pages" || arg.startsWith("--pages="))) {
      const { value, nextIndex } = readValue(argv, i, "--pages");
      opts.expectedPages = parseStrictInt(value, "--pages", 1);
      i = nextIndex;
    } else if (!positionalOnly && (arg === "--min-chars" || arg.startsWith("--min-chars="))) {
      const { value, nextIndex } = readValue(argv, i, "--min-chars");
      opts.minChars = parseStrictInt(value, "--min-chars", 0);
      i = nextIndex;
    } else if (!positionalOnly && (arg === "--contains" || arg.startsWith("--contains="))) {
      const { value, nextIndex } = readValue(argv, i, "--contains");
      opts.requiredText.push(value);
      i = nextIndex;
    } else if (!positionalOnly && (arg === "--dump-text" || arg.startsWith("--dump-text="))) {
      const { value, nextIndex } = readValue(argv, i, "--dump-text");
      opts.dumpText = value;
      i = nextIndex;
    } else if (!positionalOnly && (arg === "--root" || arg.startsWith("--root="))) {
      const { value, nextIndex } = readValue(argv, i, "--root");
      opts.rootDir = value;
      i = nextIndex;
    } else if (!positionalOnly && arg === "--ascii-dates") {
      opts.asciiDates = true;
    } else if (!positionalOnly && arg.startsWith("-")) {
      throw new Error(`unknown option: ${arg}`);
    } else if (opts.pdf === null) {
      opts.pdf = arg;
    } else {
      throw new Error(`unexpected positional argument: ${arg}`);
    }
  }

  if (opts.pdf === null) {
    throw new Error(
      "usage: node verify-pdf.js <pdf> [--pages N] [--min-chars N] " +
        "[--contains TEXT] [--dump-text PATH] [--ascii-dates] [--root DIR]"
    );
  }
  return opts;
}

function main(argv = process.argv.slice(2), deps = {}) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }

  if (opts.dumpText !== null) {
    const reason = checkDumpTarget(opts.dumpText, opts.rootDir);
    if (reason) {
      console.error(`Error: --dump-text ${opts.dumpText}: ${reason}`);
      return 1;
    }
  }

  try {
    const result = verifyPdf(opts.pdf, {
      expectedPages: opts.expectedPages,
      minChars: opts.minChars,
      requiredText: opts.requiredText,
      dumpText: opts.dumpText,
      asciiDates: opts.asciiDates,
      rootDir: opts.rootDir,
      extractFn: deps.extractFn,
    });
    console.log(
      `Verified ${opts.pdf} (extractor: ${result.extractor}, pages: ${result.pages})`
    );
    return 0;
  } catch (err) {
    if (err instanceof PopplerUnavailableError) {
      console.error(`Error: ${opts.pdf}: ${err.message}`);
      return 2;
    }
    console.error(`Error: ${opts.pdf}: ${err.message}`);
    return 1;
  }
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  ALLOWED_DUMP_DIRS,
  VerificationError,
  PopplerUnavailableError,
  checkDumpTarget,
  normalizeForComparison,
  parsePageCount,
  findNonAsciiDateRanges,
  extractTextLayer,
  verifyPdf,
  parseCliArgs,
  main,
};
