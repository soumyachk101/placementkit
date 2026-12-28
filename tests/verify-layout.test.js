/**
 * [INPUT]: depends on node:assert/strict, node:fs, node:os, node:path, node:test, and ../tools/verify-layout
 * [OUTPUT]: exercises bbox XML parsing, list-marker text_x logic, hole/footer/thin-page/orphan detection, pdftotext candidate probing, and CLI exit codes
 * [POS]: offline unit tests under tests/ running without Poppler or real PDFs
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  analyzeLayout,
  computeTextStart,
  findOrphans,
  findPdftotext,
  main,
  parseBboxXml,
  parsePdf,
  resetPdftotextCache,
} = require("../tools/verify-layout");

const A4_HEIGHT = 842;

function line(top, opts = {}) {
  const height = opts.height ?? 10;
  return {
    top,
    bottom: opts.bottom ?? top + height,
    left: opts.left ?? 50,
    height,
    text: opts.text ?? "Sample line",
    textLeft: opts.textLeft ?? null,
  };
}

test("parseBboxXml groups words by rounded yMin, decodes XML entities, and records textLeft after markers", () => {
  const xml = [
    '<doc><page width="595.28" height="841.89">',
    '  <word xMin="72.1" yMin="100.2" xMax="120.0" yMax="112.2">R&amp;D</word>',
    '  <word xMin="58.9" yMin="100.4" xMax="64.0" yMax="112.4">\u2022</word>',
    '  <word xMin="59.5" yMin="120.0" xMax="130.0" yMax="136.0">Experience</word>',
    '  <word xMin="69.4" yMin="140.0" xMax="75.0" yMax="150.0">-</word>',
    '  <word xMin="80.0" yMin="140.0" xMax="120.0" yMax="150.0">ASCII</word>',
    "</page></doc>",
  ].join("\n");

  const pages = parseBboxXml(xml);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].width, 595.28);
  assert.equal(pages[0].height, 841.89);
  assert.equal(pages[0].lines.length, 3);

  assert.equal(pages[0].lines[0].text, "\u2022 R&D");
  assert.equal(pages[0].lines[0].left, 58.9);
  assert.equal(pages[0].lines[0].textLeft, 72.1);

  assert.equal(pages[0].lines[1].text, "Experience");
  assert.equal(pages[0].lines[1].textLeft, null);

  // ASCII hyphen is not treated as a Unicode list marker.
  assert.equal(pages[0].lines[2].text, "- ASCII");
  assert.equal(pages[0].lines[2].textLeft, null);
});

test("computeTextStart ignores Unicode list markers only and returns null for bare markers", () => {
  assert.equal(
    computeTextStart([
      { xMin: 58.9, text: "\u2022" },
      { xMin: 72.1, text: "Built" },
    ]),
    72.1
  );
  assert.equal(
    computeTextStart([
      { xMin: 58.9, text: "\u25aa" },
      { xMin: 64.0, text: "\u00b7" },
      { xMin: 75.0, text: "Item" },
    ]),
    75.0
  );
  assert.equal(computeTextStart([{ xMin: 58.9, text: "\u2022" }]), null);
  for (const glyph of ["-", "*", "\u2013", "\u2014", "\u25cb"]) {
    assert.equal(
      computeTextStart([
        { xMin: 60, text: glyph },
        { xMin: 72, text: "text" },
      ]),
      null
    );
  }
});

test("analyzeLayout detects internal holes, early non-final pages, footer crowding, and thin final pages", () => {
  const pages = [
    {
      height: A4_HEIGHT,
      lines: [
        line(50, { text: "Header" }),
        line(64, { text: "Role" }),
        line(78, { text: "Summary" }),
        line(400, { text: "After hole" }), // 322pt gap (>100pt) and ends 432pt early (>25%)
        line(775, { text: "Spilled body line" }),
        line(800, { text: "1/2" }), // 2 lines in bottom 90pt band
      ],
    },
    {
      height: A4_HEIGHT,
      lines: [
        line(60, { text: "Trailing line" }), // >35% empty on final page of 2-page PDF
        line(800, { text: "2/2" }),
      ],
    },
  ];

  const result = analyzeLayout(pages);
  assert.equal(result.pageCount, 2);
  assert.equal(result.pages[0].largestGap, 322);
  assert.equal(result.pages[0].largestGapY, 78);
  assert.equal(result.pages[0].bottomSpace, 432);
  assert.equal(result.pages[0].footerCrowded, true);
  assert.equal(result.pages[1].footerCrowded, false);

  assert.ok(result.problems.some((p) => /hole/.test(p)));
  assert.ok(result.problems.some((p) => /ends 432pt .* early/.test(p)));
  assert.ok(result.problems.some((p) => /bottom 90pt margin band/.test(p)));
  assert.ok(result.problems.some((p) => /last page and .* empty/.test(p)));
});

test("analyzeLayout accepts a clean balanced single-page layout and flags empty pages", () => {
  const cleanLines = [];
  for (let y = 50; y <= 720; y += 18) {
    cleanLines.push(line(y, { text: `Line ${y}` }));
  }
  cleanLines.push(line(800, { text: "1/1" }));

  const clean = analyzeLayout([{ height: A4_HEIGHT, lines: cleanLines }]);
  assert.deepEqual(clean.problems, []);

  const empty = analyzeLayout([{ height: A4_HEIGHT, lines: [] }]);
  assert.equal(empty.problems.length, 1);
  assert.match(empty.problems[0], /contains no text/);
});

test("findOrphans detects stranded headings, orphaned entry headers, and lone split list markers", () => {
  const headingBreak = findOrphans([
    {
      height: A4_HEIGHT,
      lines: [line(50), line(64), line(700, { height: 16, text: "Education" })],
    },
    {
      height: A4_HEIGHT,
      lines: [line(60, { text: "State University" }), line(74, { left: 70 })],
    },
  ]);
  assert.ok(headingBreak.some((p) => /ends on the section heading/.test(p)));

  const orphanHeader = findOrphans([
    {
      height: A4_HEIGHT,
      lines: [line(50, { left: 50 }), line(700, { left: 50, text: "Software Engineer" })],
    },
    {
      height: A4_HEIGHT,
      lines: [line(60, { left: 70, text: "- built pipeline" })],
    },
  ]);
  assert.ok(orphanHeader.some((p) => /orphaned from its bullets/.test(p)));

  const loneMarker = findOrphans([
    {
      height: A4_HEIGHT,
      lines: [line(50, { left: 50 }), line(700, { left: 50, text: "\u25cf" })],
    },
    {
      height: A4_HEIGHT,
      lines: [line(60, { left: 70, text: "continued bullet text" })],
    },
  ]);
  assert.ok(loneMarker.some((p) => /lone list marker/.test(p)));
});

test("findOrphans compares text x after Unicode list markers and ignores running headers", () => {
  // Wrapped bullet with merged marker: text starts at 72.1 on both pages -> clean.
  const wrappedBullet = findOrphans([
    {
      height: A4_HEIGHT,
      lines: [
        line(50, { left: 59.5, text: "Data Intern 2024-2025" }),
        line(700, {
          left: 58.9,
          textLeft: 72.1,
          text: "\u2022 Built automated ingestion checks",
        }),
      ],
    },
    {
      height: A4_HEIGHT,
      lines: [line(60, { left: 72.1, text: "across twelve warehouse tables" })],
    },
  ]);
  assert.deepEqual(wrappedBullet, []);

  // Entry header at 59.5 followed by bullet whose marker starts at 58.9 but text at 71.6 -> orphan.
  const mergedBulletAfterHeader = findOrphans([
    {
      height: A4_HEIGHT,
      lines: [line(700, { left: 59.5, text: "Backend Intern 2024-2025" })],
    },
    {
      height: A4_HEIGHT,
      lines: [
        line(60, {
          left: 58.9,
          textLeft: 71.6,
          text: "\u2022 Reduced API latency by 30%",
        }),
      ],
    },
  ]);
  assert.ok(mergedBulletAfterHeader.some((p) => /orphaned from its bullets/.test(p)));

  // Running header set far right (>60pt) is ignored; real body line behind it is still checked.
  const orphanBehindHeader = findOrphans([
    {
      height: A4_HEIGHT,
      lines: [
        line(50, { left: 59.5, text: "Experience" }),
        line(700, { left: 70.4, text: "Research Assistant" }),
      ],
    },
    {
      height: A4_HEIGHT,
      lines: [
        line(27, { left: 459.8, text: "Candidate CV" }),
        line(64, { left: 81.3, text: "Ran benchmark suite" }),
      ],
    },
  ]);
  assert.ok(orphanBehindHeader.some((p) => /orphaned from its bullets/.test(p)));
});

test("findPdftotext prefers the first executable advertising -bbox and deduplicates PATH entries", () => {
  const probed = [];
  const selected = findPdftotext({
    envPath: ["/xpdf/bin", "/xpdf/bin", "/poppler/bin"].join(path.delimiter),
    isExecutable: (candidate) =>
      candidate === path.join("/xpdf/bin", "pdftotext") ||
      candidate === path.join("/poppler/bin", "pdftotext"),
    probeBbox: (candidate) => {
      probed.push(candidate);
      return candidate === path.join("/poppler/bin", "pdftotext");
    },
  });
  assert.equal(selected, path.join("/poppler/bin", "pdftotext"));
  assert.deepEqual(probed, [
    path.join("/xpdf/bin", "pdftotext"),
    path.join("/poppler/bin", "pdftotext"),
  ]);
});

test("parsePdf reports skippable error when pdftotext is missing or fails -bbox", () => {
  resetPdftotextCache();
  assert.throws(
    () => parsePdf("cv.pdf", { findBinary: () => null }),
    /not found/
  );
  assert.throws(
    () =>
      parsePdf("cv.pdf", {
        findBinary: () => "/usr/bin/pdftotext",
        runner: () => {
          const err = new Error("unknown flag");
          err.stderr = "Error: unknown option -bbox";
          throw err;
        },
      }),
    /bounding boxes/
  );
});

test("main exits 2 with skipped: when extractor fails, 1 on layout issues, and 0 when clean", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pk-verify-layout-"));
  const pdf = path.join(tmpDir, "cv.pdf");
  fs.writeFileSync(pdf, "%PDF-1.4\n");

  const errors = [];
  const logs = [];
  const origError = console.error;
  const origLog = console.log;
  console.error = (msg) => errors.push(String(msg));
  console.log = (msg) => logs.push(String(msg));
  try {
    const skipCode = main([pdf], {
      parsePdfFn: () => {
        throw new Error("no -bbox");
      },
    });
    assert.equal(skipCode, 2);
    assert.match(errors.at(-1), /^skipped:/);

    const badCode = main([pdf], {
      parsePdfFn: () => [
        { height: A4_HEIGHT, lines: [line(50), line(400)] },
      ],
    });
    assert.equal(badCode, 1);
    assert.match(logs.join("\n"), /LAYOUT PROBLEMS:/);

    const goodLines = [];
    for (let y = 50; y <= 720; y += 20) goodLines.push(line(y));
    const okCode = main([pdf], {
      parsePdfFn: () => [{ height: A4_HEIGHT, lines: goodLines }],
    });
    assert.equal(okCode, 0);
    assert.match(logs.at(-1), /layout: clean/);
  } finally {
    console.error = origError;
    console.log = origLog;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
