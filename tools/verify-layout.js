#!/usr/bin/env node
/**
 * [INPUT]: depends on node:child_process, node:fs, node:path, and Poppler `pdftotext -bbox` when reading PDFs from disk
 * [OUTPUT]: exports thresholds, LIST_MARKERS, computeTextStart, parseBboxXml, findOrphans, analyzeLayout, findPdftotext, resetPdftotextCache, parsePdf, formatReport, main; provides CLI for PDF page-layout inspection
 * [POS]: geometry-based layout verifier under tools/, catching visual break defects (holes, thin pages, footer spill, stranded headings, orphaned headers, split bullets) that pass verify-pdf.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const GAP_LIMIT_PT = 100.0;
const BOTTOM_LIMIT_FRACTION = 0.25;
const LAST_PAGE_THIN_FRACTION = 0.35;
const FOOTER_BAND_PT = 90.0;
const INDENT_PT = 8.0;
const SAME_PRINTED_LINE_PT = 3.0;
const SET_IN_LIMIT_PT = 60.0;
const HEADING_HEIGHT_RATIO = 1.25;

// Unicode bullet markers only: ASCII '-', '*', and dashes can legitimately start prose lines.
const LIST_MARKERS = new Set(["\u2022", "\u2023", "\u25aa", "\u25cf", "\u00b7"]);

const PAGE_RE = /<page\b([^>]*)>([\s\S]*?)<\/page>/g;
const WORD_RE = /<word\b([^>]*)>([^<]*)<\/word>/g;
const ATTR_RE = /([A-Za-z][\w-]*)\s*=\s*"([^"]*)"/g;
const TEXT_CONTENT_RE = /[\p{L}\p{N}_]/u;
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;

let cachedPdftotext;

function parseAttrs(raw) {
  const attrs = Object.create(null);
  ATTR_RE.lastIndex = 0;
  let match;
  while ((match = ATTR_RE.exec(raw)) !== null) {
    attrs[match[1]] = match[2];
  }
  return attrs;
}

function decodeXmlEntities(text) {
  return String(text ?? "")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function isMarkerOnlyWord(text) {
  if (!text) return false;
  for (const ch of text) {
    if (!LIST_MARKERS.has(ch)) return false;
  }
  return true;
}

function computeTextStart(sortedWords) {
  let lead = 0;
  while (lead < sortedWords.length && isMarkerOnlyWord(sortedWords[lead].text)) {
    lead++;
  }
  return lead > 0 && lead < sortedWords.length ? sortedWords[lead].xMin : null;
}

function lineTextX(line) {
  return line.textLeft === null || line.textLeft === undefined ? line.left : line.textLeft;
}

function parseBboxXml(xml) {
  const source = String(xml ?? "");
  const pages = [];
  PAGE_RE.lastIndex = 0;

  let pageMatch;
  while ((pageMatch = PAGE_RE.exec(source)) !== null) {
    const pageAttrs = parseAttrs(pageMatch[1]);
    const width = Number.parseFloat(pageAttrs.width);
    const height = Number.parseFloat(pageAttrs.height);
    if (!Number.isFinite(height)) continue;

    const buckets = new Map();
    const bodyXml = pageMatch[2];
    WORD_RE.lastIndex = 0;

    let wordMatch;
    while ((wordMatch = WORD_RE.exec(bodyXml)) !== null) {
      const attrs = parseAttrs(wordMatch[1]);
      const xMin = Number.parseFloat(attrs.xMin);
      const yMin = Number.parseFloat(attrs.yMin);
      const yMax = Number.parseFloat(attrs.yMax);
      if (!Number.isFinite(xMin) || !Number.isFinite(yMin) || !Number.isFinite(yMax)) {
        continue;
      }
      const text = decodeXmlEntities(wordMatch[2]);
      if (!text.trim()) continue;

      const bucketKey = Math.round(yMin);
      let words = buckets.get(bucketKey);
      if (!words) {
        words = [];
        buckets.set(bucketKey, words);
      }
      words.push({ xMin, yMin, yMax, text });
    }

    const lines = [];
    for (const words of buckets.values()) {
      words.sort((a, b) => a.xMin - b.xMin || a.yMin - b.yMin);
      let top = Infinity;
      let bottom = -Infinity;
      let left = Infinity;
      let heightMax = 0;
      for (const word of words) {
        if (word.yMin < top) top = word.yMin;
        if (word.yMax > bottom) bottom = word.yMax;
        if (word.xMin < left) left = word.xMin;
        const wordHeight = word.yMax - word.yMin;
        if (wordHeight > heightMax) heightMax = wordHeight;
      }
      lines.push({
        top,
        bottom,
        left,
        height: heightMax,
        text: words.map((w) => w.text).join(" "),
        textLeft: computeTextStart(words),
      });
    }

    lines.sort((a, b) => a.top - b.top || a.left - b.left);
    pages.push({
      width: Number.isFinite(width) ? width : 0,
      height,
      lines,
    });
  }

  return pages;
}

function normalizePage(page) {
  const height = Number(page.height);
  const lines = [...(page.lines ?? [])].sort((a, b) => a.top - b.top || a.left - b.left);
  const cutoff = height - FOOTER_BAND_PT;
  const body = lines.filter((line) => line.top < cutoff);
  const footerTops = new Set(
    lines
      .filter((line) => line.top >= cutoff)
      .map((line) => Math.round(line.top * 10) / 10)
  );

  let bottomSpace = height;
  let leftEdge = 0;
  let bodyMedianHeight = 0;
  let largestGap = 0;
  let largestGapY = 0;

  if (body.length > 0) {
    let maxBottom = -Infinity;
    let minLeft = Infinity;
    const heights = [];
    const topSet = new Set();

    for (const line of body) {
      if (line.bottom > maxBottom) maxBottom = line.bottom;
      if (line.left < minLeft) minLeft = line.left;
      heights.push(line.height);
      topSet.add(Math.round(line.top * 10) / 10);
    }

    bottomSpace = height - maxBottom;
    leftEdge = minLeft;
    heights.sort((a, b) => a - b);
    bodyMedianHeight = heights[Math.floor(heights.length / 2)];

    const tops = [...topSet].sort((a, b) => a - b);
    for (let i = 0; i < tops.length - 1; i++) {
      const gap = tops[i + 1] - tops[i];
      if (gap > largestGap) {
        largestGap = gap;
        largestGapY = tops[i];
      }
    }
  }

  return {
    width: page.width ?? 0,
    height,
    lines,
    body,
    empty: body.length === 0,
    bottomSpace,
    bottomFraction: height > 0 ? bottomSpace / height : 0,
    leftEdge,
    bodyMedianHeight,
    footerCrowded: footerTops.size > 1,
    largestGap,
    largestGapY,
  };
}

function isHeadingLine(line, pageInfo) {
  return pageInfo.bodyMedianHeight > 0 && line.height > pageInfo.bodyMedianHeight * HEADING_HEIGHT_RATIO;
}

function printedTextX(lines) {
  let minX = null;
  for (const line of lines) {
    if (!TEXT_CONTENT_RE.test(line.text)) continue;
    const x = lineTextX(line);
    if (minX === null || x < minX) minX = x;
  }
  return minX;
}

function findOrphans(rawPages) {
  const pages = rawPages.map((p) => (Array.isArray(p.body) ? p : normalizePage(p)));
  const problems = [];
  const allBody = [];
  for (const page of pages) {
    for (const line of page.body) allBody.push(line);
  }
  if (allBody.length === 0) return problems;

  const docLeft = Math.min(...allBody.map((line) => line.left));
  const isIndented = (line) => line.left > docLeft + INDENT_PT;

  for (let i = 0; i < pages.length - 1; i++) {
    const here = pages[i];
    const next = pages[i + 1];
    if (here.empty || next.empty) continue;

    const last = here.body[here.body.length - 1];
    const first = next.body[0];

    if (isHeadingLine(last, here)) {
      problems.push(
        `p${i + 1} ends on the section heading ${JSON.stringify(last.text.trim())} ` +
          `with its content on p${i + 2}. Shorten the following entry or move the heading ` +
          "with its first entry onto the next page."
      );
      continue;
    }

    const tail = here.body.filter((line) => line.top >= last.top - SAME_PRINTED_LINE_PT);
    const lastX = printedTextX(tail);
    if (lastX === null) {
      if (!isIndented(last) && isIndented(first)) {
        problems.push(
          `p${i + 1} ends on a lone list marker whose text continues on p${i + 2} ` +
            `(${JSON.stringify(first.text.trim().slice(0, 60))}): a bullet is split across ` +
            "the page break. Shorten earlier content so the item stays together."
        );
      }
      continue;
    }

    const opener = next.body.find(
      (line) => TEXT_CONTENT_RE.test(line.text) && lineTextX(line) <= docLeft + SET_IN_LIMIT_PT
    );
    if (!opener) continue;

    const head = next.body.filter((line) => Math.abs(line.top - opener.top) <= SAME_PRINTED_LINE_PT);
    const nextX = printedTextX(head);
    if (nextX !== null && nextX > lastX + INDENT_PT) {
      const textTail = tail.filter((line) => TEXT_CONTENT_RE.test(line.text));
      const shown = textTail.reduce((best, cur) =>
        cur.text.length > best.text.length ? cur : best
      );
      problems.push(
        `p${i + 1} ends on ${JSON.stringify(shown.text.trim().slice(0, 60))} while the text ` +
          `on p${i + 2} starts further in (${JSON.stringify(opener.text.trim().slice(0, 60))}): ` +
          "an entry header is orphaned from its bullets. Keep the entry header with its body " +
          "using a page break or tighter wording."
      );
    }
  }

  return problems;
}

function analyzeLayout(rawPages) {
  const pages = (rawPages ?? []).map(normalizePage);
  const problems = [];
  const summaries = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const pageNum = i + 1;

    if (page.empty) {
      problems.push(`p${pageNum} contains no text`);
      summaries.push({
        page: pageNum,
        height: page.height,
        empty: true,
        topY: null,
        bottomY: null,
        bottomSpace: page.bottomSpace,
        bottomFraction: 1,
        largestGap: 0,
        largestGapY: 0,
        footerCrowded: page.footerCrowded,
        bodyMedianHeight: 0,
      });
      continue;
    }

    const topY = page.body[0].top;
    const bottomY = page.body[page.body.length - 1].bottom;
    summaries.push({
      page: pageNum,
      height: page.height,
      empty: false,
      topY,
      bottomY,
      bottomSpace: page.bottomSpace,
      bottomFraction: page.bottomFraction,
      largestGap: page.largestGap,
      largestGapY: page.largestGapY,
      footerCrowded: page.footerCrowded,
      bodyMedianHeight: page.bodyMedianHeight,
    });

    if (page.largestGap > GAP_LIMIT_PT) {
      problems.push(
        `p${pageNum} has a ${Math.round(page.largestGap)}pt hole at y${Math.round(page.largestGapY)} ` +
          `(~${Math.round(page.largestGap / 14)} blank lines). Shorten the entry below the hole ` +
          "or move a shorter section ahead of it."
      );
    }
    if (i < pages.length - 1 && page.bottomFraction > BOTTOM_LIMIT_FRACTION) {
      problems.push(
        `p${pageNum} ends ${Math.round(page.bottomSpace)}pt ` +
          `(${Math.round(page.bottomFraction * 100)}%) early although more pages follow, ` +
          "which reads as a broken page break."
      );
    }
    if (page.footerCrowded) {
      problems.push(
        `p${pageNum} has body text inside the bottom ${FOOTER_BAND_PT}pt margin band, ` +
          "colliding with the footer. Remove negative vertical spacing or trim content."
      );
    }
    if (pages.length > 1 && i === pages.length - 1 && page.bottomFraction > LAST_PAGE_THIN_FRACTION) {
      problems.push(
        `p${pageNum} is the last page and ${Math.round(page.bottomFraction * 100)}% empty, ` +
          "which reads as an unfinished document. Restore high-value content or tighten to one page."
      );
    }
  }

  problems.push(...findOrphans(pages));
  return {
    pageCount: pages.length,
    pages: summaries,
    problems,
  };
}

function defaultIsExecutable(candidate) {
  try {
    if (!fs.statSync(candidate).isFile()) return false;
    if (process.platform !== "win32") {
      fs.accessSync(candidate, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function defaultProbeBbox(candidate) {
  try {
    const out = execFileSync(candidate, ["-h"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 4 * 1024 * 1024,
    });
    return String(out ?? "").includes("-bbox");
  } catch (err) {
    // Some pdftotext builds print usage text and exit non-zero on -h.
    const combined = `${err?.stdout ?? ""}\n${err?.stderr ?? ""}`;
    return combined.includes("-bbox");
  }
}

function candidateNames() {
  if (process.platform !== "win32") return ["pdftotext"];
  const rawExt = process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD";
  return rawExt
    .split(";")
    .filter(Boolean)
    .map((ext) => `pdftotext${ext.toLowerCase()}`);
}

function findPdftotext(options = {}) {
  const useCache = Object.keys(options).length === 0;
  if (useCache && cachedPdftotext !== undefined) {
    return cachedPdftotext;
  }

  const envPath = options.envPath ?? process.env.PATH ?? "";
  const isExecutable = options.isExecutable ?? defaultIsExecutable;
  const probeBbox = options.probeBbox ?? defaultProbeBbox;
  const names = candidateNames();

  const candidates = [];
  const seen = new Set();
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (seen.has(candidate)) continue;
      if (isExecutable(candidate)) {
        seen.add(candidate);
        candidates.push(candidate);
      }
    }
  }

  let chosen = null;
  if (candidates.length > 0) {
    chosen = candidates.find((candidate) => probeBbox(candidate)) ?? candidates[0];
  }
  if (useCache) cachedPdftotext = chosen;
  return chosen;
}

function resetPdftotextCache() {
  cachedPdftotext = undefined;
}

function parsePdf(pdfPath, deps = {}) {
  const findBinary = deps.findBinary ?? findPdftotext;
  const runner =
    deps.runner ??
    ((binary, args) =>
      execFileSync(binary, args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: MAX_BUFFER_BYTES,
      }));

  const binary = findBinary();
  if (!binary) {
    throw new Error(
      "pdftotext (Poppler) not found; install poppler-utils " +
        "(macOS: brew install poppler, Debian/Ubuntu: apt install poppler-utils, " +
        "Windows: choco install poppler)"
    );
  }

  let xml;
  try {
    xml = runner(binary, ["-bbox", "-enc", "UTF-8", pdfPath, "-"]);
  } catch (err) {
    const stderrLines = String(err?.stderr ?? "")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    const detail = stderrLines[0] || err?.message || `exit ${err?.status ?? "unknown"}`;
    throw new Error(
      `pdftotext could not produce bounding boxes for ${pdfPath} (${detail}); ` +
        "either no pdftotext on PATH supports -bbox (for example an xpdf build), " +
        "or Poppler aborted on an empty PDF Info dictionary field"
    );
  }

  return parseBboxXml(xml);
}

function formatReport(pdfPath, analysis) {
  const lines = [
    `${pdfPath}: ${analysis.pageCount} page(s) (page count is verify-pdf.js's job, not checked here)`,
  ];
  for (const page of analysis.pages) {
    if (page.empty) {
      lines.push(`  p${page.page}: EMPTY`);
    } else {
      lines.push(
        `  p${page.page}: text y ${Math.round(page.topY)}..${Math.round(page.bottomY)} ` +
          `of ${Math.round(page.height)}pt | bottom ${Math.round(page.bottomSpace)}pt ` +
          `(${Math.round(page.bottomFraction * 100)}%) | largest gap ` +
          `${Math.round(page.largestGap)}pt at y${Math.round(page.largestGapY)}`
      );
    }
  }
  return lines.join("\n");
}

function main(argv = process.argv.slice(2), deps = {}) {
  const args = argv.filter((arg) => arg !== "--");
  if (args.length !== 1 || args[0].startsWith("-")) {
    console.error("usage: node verify-layout.js <pdf>");
    return 2;
  }

  const pdfPath = args[0];
  if (!fs.existsSync(pdfPath)) {
    console.error(`error: ${pdfPath} not found`);
    return 2;
  }

  let pages;
  try {
    pages = (deps.parsePdfFn ?? parsePdf)(pdfPath);
  } catch (err) {
    console.error(`skipped: ${err.message}`);
    return 2;
  }

  const analysis = analyzeLayout(pages);
  console.log(formatReport(pdfPath, analysis));
  if (analysis.problems.length > 0) {
    console.log("\nLAYOUT PROBLEMS:");
    for (const problem of analysis.problems) {
      console.log(`  - ${problem}`);
    }
    return 1;
  }
  console.log("layout: clean");
  return 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  GAP_LIMIT_PT,
  BOTTOM_LIMIT_FRACTION,
  LAST_PAGE_THIN_FRACTION,
  FOOTER_BAND_PT,
  INDENT_PT,
  SAME_PRINTED_LINE_PT,
  SET_IN_LIMIT_PT,
  HEADING_HEIGHT_RATIO,
  LIST_MARKERS,
  computeTextStart,
  parseBboxXml,
  findOrphans,
  analyzeLayout,
  findPdftotext,
  resetPdftotextCache,
  parsePdf,
  formatReport,
  main,
};
