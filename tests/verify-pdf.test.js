/**
 * [INPUT]: depends on node:assert/strict, node:fs, node:os, node:path, node:test, and ../tools/verify-pdf
 * [OUTPUT]: exercises verify-pdf.js text folding, ASCII date checks, dump-text path guards, Poppler error handling, and CLI exit codes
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
  PopplerUnavailableError,
  VerificationError,
  checkDumpTarget,
  extractTextLayer,
  findNonAsciiDateRanges,
  main,
  normalizeForComparison,
  parseCliArgs,
  parsePageCount,
  verifyPdf,
} = require("../tools/verify-pdf");

function withTempWorkspace(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pk-verify-pdf-"));
  const pdf = path.join(root, "sample.pdf");
  fs.writeFileSync(pdf, "%PDF-1.4\n");
  try {
    fn({ root, pdf });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("parsePageCount extracts pdfinfo page counts and rejects missing lines", () => {
  assert.equal(parsePageCount("Title: Resume\nPages:          2\n"), 2);
  assert.throws(
    () => parsePageCount("Title: Resume\n"),
    (err) => err instanceof VerificationError && /page count/.test(err.message)
  );
});

test("normalizeForComparison folds NFC, LaTeX punctuation, nbsp, and whitespace symmetrically", () => {
  assert.equal(normalizeForComparison("Master\u2019s degree"), "Master's degree");
  assert.equal(normalizeForComparison("\u2018quoted\u2019"), "'quoted'");
  assert.equal(normalizeForComparison("\u201cCloud Native\u201d"), '"Cloud Native"');
  assert.equal(normalizeForComparison("2016\u20132024"), "2016-2024");
  assert.equal(normalizeForComparison("lead\u2014engineer"), "lead-engineer");
  assert.equal(normalizeForComparison("EUR\u00a0600k"), "EUR 600k");
  assert.equal(
    normalizeForComparison("Gene\u0300ve Universite\u0301"),
    "Gen\u00e8ve Universit\u00e9"
  );
  assert.equal(normalizeForComparison("  Work\n\t Experience  "), "Work Experience");
  assert.equal(normalizeForComparison("Master\u2019s"), normalizeForComparison("Master's"));
});

test("findNonAsciiDateRanges catches real Unicode-dash date pairs with code points", () => {
  const cases = [
    ["2016\u20132024", "U+2013"],
    ["MSc Computer Science, 2016\u201317", "U+2013"],
    ["03/2016\u201307/2024", "U+2013"],
    ["01.2016 \u2013 12.2024", "U+2013"],
    ["2016-03\u20132024-07", "U+2013"],
    ["2016/17\u20132018/19", "U+2013"],
    ["01.03.2016\u201331.07.2024", "U+2013"],
    ["2016\u201307/2024", "U+2013"],
    ["Mar 2016 \u2013 Present", "U+2013"],
    ["\u2013 2024", "U+2013"],
    ["2016\u20102024", "U+2010"],
    ["2016\u20112024", "U+2011"],
    ["2016\u20122024", "U+2012"],
    ["2016\u20142024", "U+2014"],
    ["2016\u20152024", "U+2015"],
    ["2016\u22122024", "U+2212"],
    ["2016\u20132024 (120000 users)", "U+2013"],
  ];

  for (const [input, expectedCode] of cases) {
    const hits = findNonAsciiDateRanges(input);
    assert.equal(hits.length, 1, `expected 1 hit for ${JSON.stringify(input)}`);
    assert.equal(hits[0].codePoint, expectedCode);
  }
});

test("findNonAsciiDateRanges skips ASCII hyphens, cross-line dashes, and quantity ranges", () => {
  const cleanCases = [
    "2016-2024\nMar 2016 - Jul 2016\n",
    "EUR 600k\u20131M, 12\u201315 engineers",
    "EUR 1500\u20132000 stipend",
    "Scaled API from 2000\u20135000 requests/s",
    "Grew budget DKK 120000\u2013200000",
    "Budget \u20ac2000\u2013\u20ac5000 per month",
    "Budget $2000\u2013$2024 per month",
    "Budget 1500\u00a3\u20132000\u00a3 per month",
    "items 17\u20132016",
    "Heading 1998-2004\n\u2013 bullet note\n",
    "Metrics \u2013\n2016 onwards\n",
  ];

  for (const input of cleanCases) {
    assert.deepEqual(findNonAsciiDateRanges(input), [], `unexpected hit in ${JSON.stringify(input)}`);
  }
});

test("findNonAsciiDateRanges preserves document order across multiple lines", () => {
  const text = "2016\u20132024 role\nbody line\nJan 2019 \u2013 Dec 2022 degree\n";
  const hits = findNonAsciiDateRanges(text);
  assert.deepEqual(
    hits.map((h) => h.line),
    ["2016\u20132024 role", "Jan 2019 \u2013 Dec 2022 degree"]
  );
});

test("extractTextLayer invokes pdftotext and pdfinfo with expected flags", () => {
  const calls = [];
  const runner = (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === "pdftotext") return "Resume text";
    return "Pages: 2\n";
  };
  const result = extractTextLayer("/tmp/cv.pdf", runner);
  assert.deepEqual(result, { text: "Resume text", pages: 2, extractor: "pdftotext" });
  assert.deepEqual(calls, [
    ["pdftotext", ["-layout", "-enc", "UTF-8", "/tmp/cv.pdf", "-"]],
    ["pdfinfo", ["/tmp/cv.pdf"]],
  ]);
});

test("verifyPdf validates pages, minChars, folded contains, raw ascii-dates, and raw dump", () => {
  withTempWorkspace(({ root, pdf }) => {
    const raw = "Master\u2019s degree in Statistics\nUniversite\u0301 de Gene\u0300ve\n2016\u20132024\n";
    const extractFn = () => ({ text: raw, pages: 2, extractor: "pdftotext" });

    // --contains folds typographic punctuation and decomposed accents.
    const ok = verifyPdf(pdf, {
      expectedPages: 2,
      minChars: 20,
      requiredText: ["Master's degree", "Universit\u00e9 de Gen\u00e8ve", "2016-2024"],
      extractFn,
    });
    assert.equal(ok.pages, 2);

    // Raw dump is preserved unfolded even when --ascii-dates fails.
    const dumpPath = path.join("job-search", "cv", "resume.txt");
    assert.throws(
      () =>
        verifyPdf(pdf, {
          expectedPages: 2,
          requiredText: ["2016-2024"],
          dumpText: dumpPath,
          asciiDates: true,
          rootDir: root,
          extractFn,
        }),
      (err) => err instanceof VerificationError && /U\+2013/.test(err.message)
    );
    assert.equal(fs.readFileSync(path.join(root, dumpPath), "utf8"), raw);

    assert.throws(
      () => verifyPdf(pdf, { expectedPages: 1, extractFn }),
      /expected 1 page.*found 2/
    );
    assert.throws(
      () => verifyPdf(pdf, { minChars: 500, extractFn }),
      /expected at least 500/
    );
    assert.throws(
      () => verifyPdf(pdf, { requiredText: ["Missing Section"], extractFn }),
      /Missing Section/
    );
    assert.throws(
      () => verifyPdf(path.join(root, "nope.pdf"), { extractFn }),
      /PDF does not exist/
    );
  });
});

test("checkDumpTarget allows documented folders and blocks escapes, wrong extensions, and symlinks", () => {
  withTempWorkspace(({ root }) => {
    const allowedRel = [
      path.join("job-search", "cv", "main.txt"),
      path.join("job-search", "cover-letters", "acme.txt"),
      path.join("cv", "main.txt"),
      path.join("cover-letters", "acme.txt"),
    ];
    for (const rel of allowedRel) {
      assert.equal(checkDumpTarget(rel, root), null, `expected allowed: ${rel}`);
    }

    fs.mkdirSync(path.join(root, "cv"), { recursive: true });
    assert.match(checkDumpTarget(path.join("cv", "main.md"), root), /\.txt/);
    assert.match(checkDumpTarget(path.join("tools", "notes.txt"), root), /inside/);
    assert.match(checkDumpTarget(path.join("cv", "..", "tools", "escape.txt"), root), /inside/);
    assert.match(checkDumpTarget(path.resolve(root, "..", "outside.txt"), root), /inside/);

    // Symlink leaf inside cv/ pointing outside must be rejected.
    const outsideFile = path.join(root, "outside.txt");
    fs.writeFileSync(outsideFile, "secret");
    const linkLeaf = path.join(root, "cv", "linked.txt");
    let symlinkCreated = true;
    try {
      fs.symlinkSync(outsideFile, linkLeaf);
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      assert.equal(checkDumpTarget(linkLeaf, root), "must not be a symlink");
    }

    // Symlinked allowed directory pointing outside root must be rejected.
    const extDir = fs.mkdtempSync(path.join(os.tmpdir(), "pk-ext-"));
    try {
      const symDir = path.join(root, "cover-letters");
      let dirLinkCreated = true;
      try {
        fs.symlinkSync(extDir, symDir);
      } catch {
        dirLinkCreated = false;
      }
      if (dirLinkCreated) {
        assert.match(checkDumpTarget(path.join(symDir, "out.txt"), root), /inside/);
      }
    } finally {
      fs.rmSync(extDir, { recursive: true, force: true });
    }
  });
});

test("parseCliArgs supports repeatable --contains and --ascii-dates", () => {
  const opts = parseCliArgs([
    "resume.pdf",
    "--pages",
    "2",
    "--min-chars=50",
    "--contains",
    "Skills",
    "--contains=Projects",
    "--ascii-dates",
    "--dump-text",
    "cv/resume.txt",
    "--root",
    "/tmp/ws",
  ]);
  assert.equal(opts.pdf, "resume.pdf");
  assert.equal(opts.expectedPages, 2);
  assert.equal(opts.minChars, 50);
  assert.deepEqual(opts.requiredText, ["Skills", "Projects"]);
  assert.equal(opts.asciiDates, true);
  assert.equal(opts.dumpText, "cv/resume.txt");
  assert.equal(opts.rootDir, "/tmp/ws");
  assert.throws(() => parseCliArgs([]), /usage/);
  assert.throws(() => parseCliArgs(["a.pdf", "--pages", "0"]), /integer/);
});

test("main exits 2 on missing Poppler, 1 on refused dump-text before running extractor, and 0 on clean PDF", () => {
  withTempWorkspace(({ root, pdf }) => {
    const errors = [];
    const logs = [];
    const origError = console.error;
    const origLog = console.log;
    console.error = (msg) => errors.push(String(msg));
    console.log = (msg) => logs.push(String(msg));
    try {
      // Missing Poppler -> exit 2 with install hint.
      const missingCode = main([pdf, "--root", root], {
        extractFn: () => {
          throw new PopplerUnavailableError("pdftotext");
        },
      });
      assert.equal(missingCode, 2);
      assert.match(errors.at(-1), /brew install poppler/);

      // Refused dump target -> exit 1 without invoking extractor or creating dirs.
      let called = false;
      const badDump = path.join(root, "victim", "out.txt");
      const refuseCode = main([pdf, "--root", root, "--dump-text", badDump], {
        extractFn: () => {
          called = true;
          return { text: "ok", pages: 1, extractor: "pdftotext" };
        },
      });
      assert.equal(refuseCode, 1);
      assert.equal(called, false);
      assert.equal(fs.existsSync(path.dirname(badDump)), false);

      // Clean run -> exit 0.
      const okCode = main(
        [pdf, "--root", root, "--pages", "1", "--contains", "Experience", "--ascii-dates"],
        {
          extractFn: () => ({
            text: "Experience 2023-2026\n",
            pages: 1,
            extractor: "pdftotext",
          }),
        }
      );
      assert.equal(okCode, 0);
      assert.match(logs.at(-1), /Verified/);
    } finally {
      console.error = origError;
      console.log = origLog;
    }
  });
});
