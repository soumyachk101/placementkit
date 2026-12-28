/**
 * [INPUT]: depends on node:assert/strict, node:child_process, node:fs, node:os, node:path, node:test, ../tools/salary-lookup, ../tools/salary-import
 * [OUTPUT]: unit and CLI tests covering fuzzy matching, validation, privacy footnotes, CSV/TSV import, and localized numbers
 * [POS]: verification suite for tools/salary-lookup.js and tools/salary-import.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const lookup = require("../tools/salary-lookup");
const importer = require("../tools/salary-import");

const LOOKUP_BIN = path.join(__dirname, "..", "tools", "salary-lookup.js");
const IMPORT_BIN = path.join(__dirname, "..", "tools", "salary-import.js");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("salary-lookup strips global legal suffixes and folds Nordic/German diacritics", () => {
  assert.equal(lookup.normalizeName("Acme Pvt. Ltd."), "acme");
  assert.equal(lookup.normalizeName("Northstar LLP"), "northstar");
  assert.equal(lookup.normalizeName("Helios GmbH"), "helios");
  assert.equal(lookup.normalizeName("Solaria S.A."), "solaria");
  assert.equal(lookup.normalizeName("Apex Group Holding"), "apex");
  assert.equal(lookup.normalizeName("Ørsted A/S"), "ørsted");
  assert.equal(lookup.normalizeName("Nordic Bio ApS"), "bio");
  assert.equal(lookup.normalizeName("Orbit Corp."), "orbit");
  assert.equal(lookup.normalizeName("Nova, Inc."), "nova");
  assert.equal(lookup.normalizeName("Pulse LLC"), "pulse");
  assert.equal(lookup.normalizeName("Kestrel Co., Ltd."), "kestrel");

  assert.equal(lookup.foldAscii("øæåöäü"), "oaeaaoaeu");
  assert.equal(lookup.foldAscii("ø"), "o");
  assert.equal(lookup.foldAscii("æ"), "ae");
  assert.equal(lookup.foldAscii("å"), "aa");
  assert.equal(lookup.foldAscii("ö"), "o");
  assert.equal(lookup.foldAscii("ä"), "ae");
  assert.equal(lookup.foldAscii("ü"), "u");
  assert.equal(lookup.foldAscii("Ørsted"), "orsted");
  assert.equal(lookup.foldAscii("Ålborg"), "aalborg");
});

test("salary-lookup fuzzy matches legal suffix variants, diacritics, and city filters", () => {
  const data = {
    metadata: { index_baseline: 100, index_label: "Index" },
    companies: [
      { company: "Ørsted A/S", city: "Fredericia", categories: { all_employees: { count: 40, index: 108 } } },
      { company: "Vertex Pvt. Ltd.", city: "Bengaluru", categories: { engineering: { count: 120, index: 112.5 } } },
      { company: "Meridian GmbH", city: "München", categories: { all_employees: { count: 80, index: 99 } } },
    ],
  };

  assert.equal(lookup.searchCompany(data, "Orsted")[0].company, "Ørsted A/S");
  assert.equal(lookup.searchCompany(data, "Orsted", "Fredericia").length, 1);
  assert.equal(lookup.searchCompany(data, "Orsted", "Aarhus").length, 0);
  assert.equal(lookup.searchCompany(data, "Vertex Inc")[0].company, "Vertex Pvt. Ltd.");
  assert.equal(lookup.searchCompany(data, "Meridian", "Munchen")[0].company, "Meridian GmbH");
  assert.equal(lookup.searchCompany(data, "Inc").length, 0);
});

test("salary-lookup validates metadata, categories, types, and duplicate warnings", () => {
  const badMeta = lookup.collectValidationIssues({
    metadata: { index_baseline: Number.NaN, index_label: 42 },
    companies: [],
  });
  assert.ok(badMeta.errors.some((e) => e.includes("index_baseline")));
  assert.ok(badMeta.errors.some((e) => e.includes("index_label")));

  const nullBaseline = lookup.collectValidationIssues({
    metadata: { index_baseline: null },
    companies: [],
  });
  assert.ok(nullBaseline.errors.some((e) => e.includes("index_baseline")));

  const badEntries = lookup.collectValidationIssues({
    metadata: null,
    companies: [
      { company: "Alpha Corp", categories: null },
      { company: "alpha corp", categories: { eng: { count: "50", index: true } } },
      { company: "Beta LLC", categories: { eng: "bad" } },
      { company: "Gamma", city: 123 },
    ],
  });
  assert.equal(badEntries.warnings.length, 1);
  assert.match(badEntries.warnings[0], /Duplicate company name/);
  assert.ok(badEntries.errors.some((e) => e.includes("count must be a finite number")));
  assert.ok(badEntries.errors.some((e) => e.includes("index must be a finite number or string")));
  assert.ok(badEntries.errors.some((e) => e.includes("must be an object with 'count' and/or 'index'")));
  assert.ok(badEntries.errors.some((e) => e.includes("city must be a string")));

  const validWithNulls = lookup.collectValidationIssues({
    metadata: null,
    companies: [{ company: "Solo Ltd", categories: null }],
  });
  assert.deepEqual(validWithNulls.errors, []);
  assert.deepEqual(validWithNulls.warnings, []);
});

test("salary-lookup handles null metadata/categories and prints N/A* footnote only when suppressed", () => {
  const cleanText = lookup.formatEntry(
    {
      company: "Open Labs",
      categories: { all_employees: { count: 25, index: 110 } },
    },
    null
  );
  assert.match(cleanText, /110\.0/);
  assert.match(cleanText, /\+10\.0%/);
  assert.doesNotMatch(cleanText, /N\/A\*/);
  assert.doesNotMatch(cleanText, /Too few employees/);

  const suppressedText = lookup.formatEntry(
    {
      company: "Small Team",
      categories: {
        all_employees: { count: 3, index: null },
        skipped_empty: { count: null, index: null },
      },
    },
    { index_baseline: 100, index_label: "Idx" }
  );
  assert.match(suppressedText, /N\/A\*/);
  assert.match(suppressedText, /Too few employees to publish/);
  assert.doesNotMatch(suppressedText, /Skipped Empty/);

  const nullCats = lookup.formatEntry({ company: "Bare Co", categories: null, note: "manual" }, null);
  assert.match(nullCats, /Bare Co/);
  assert.match(nullCats, /Note: manual/);
});

test("salary-lookup CLI supports --data, --root, --list-all, --json, and --validate", () => {
  const dir = makeTempDir("pk-sal-cli-");
  try {
    const jsDir = path.join(dir, "job-search");
    fs.mkdirSync(jsDir, { recursive: true });
    const dataPath = path.join(jsDir, "salary-data.json");
    fs.writeFileSync(
      dataPath,
      JSON.stringify({
        metadata: { source: "fixture", index_baseline: 100 },
        companies: [
          { company: "Acme Corp", city: "Austin", categories: { all_employees: { count: 12, index: 105 } } },
          { company: "acme corp", city: "Boston", categories: { all_employees: { count: 9, index: 102 } } },
        ],
      })
    );

    const validateOut = execFileSync(process.execPath, [LOOKUP_BIN, "--root", dir, "--validate"], {
      encoding: "utf8",
    });
    assert.match(validateOut, /Warnings:/);
    assert.match(validateOut, /Duplicate company name/);

    const listOut = execFileSync(process.execPath, [LOOKUP_BIN, "--data", dataPath, "--list-all"], {
      encoding: "utf8",
    });
    assert.match(listOut, /Acme Corp \(Austin\)/);

    const jsonOut = execFileSync(
      process.execPath,
      [LOOKUP_BIN, "--data", dataPath, "Acme", "--city", "Austin", "--json"],
      { encoding: "utf8" }
    );
    const parsed = JSON.parse(jsonOut);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].city, "Austin");

    const badPath = spawnSync(process.execPath, [LOOKUP_BIN, "--data", path.join(dir, "missing.json"), "Acme"], {
      encoding: "utf8",
    });
    assert.equal(badPath.status, 1);
    assert.match(badPath.stderr, /salary-import\.js/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("salary-import parses localized numbers and rejects ambiguous or non-finite values", () => {
  assert.equal(importer.parseNumericCell("1.234,56"), 1234.56);
  assert.equal(importer.parseNumericCell("1,234.56"), 1234.56);
  assert.equal(importer.parseNumericCell("1\u202F234,5"), 1234.5);
  assert.equal(importer.parseNumericCell("108,2"), 108.2);
  assert.equal(importer.parseNumericCell("97.5"), 97.5);
  assert.throws(() => importer.parseNumericCell("1,234"), /ambiguous comma/);
  assert.throws(() => importer.parseNumericCell("1.234"), /ambiguous dot/);
  assert.throws(() => importer.parseNumericCell("NaN"), /not numeric/);
  assert.throws(() => importer.parseNumericCell("Infinity"), /not numeric/);
  assert.throws(() => importer.parseNumericCell(Number.POSITIVE_INFINITY), /finite/);
  assert.throws(() => importer.parseNumericCell(true), /not numeric/);
  assert.throws(() => importer.parseNumericCell("12abc"), /not numeric/);
});

test("salary-import splits combined Company/City on last comma and pairs bare Count/Index", () => {
  assert.deepEqual(importer.splitCombinedCompanyCity("Ørsted A/S,Fredericia"), {
    company: "Ørsted A/S",
    city: "Fredericia",
  });
  assert.deepEqual(importer.splitCombinedCompanyCity("Rambøll Danmark A/S, Odense,Odense C"), {
    company: "Rambøll Danmark A/S, Odense",
    city: "Odense C",
  });

  const rows = [
    ["Benchmark export — notes for employer, count 99"],
    ["Company and City", "ID", "Count", "Index", "Eng Count", "Eng Index"],
    ["Northwind A/S, Odense,Odense C", "42", "50", "104,5", "12", "112,0"],
    ["Empty Co,Aarhus", "43", "", "", "", ""],
  ];
  const { companies, warnings } = importer.parseRowsToCompanies(rows);
  assert.equal(warnings.length, 0);
  assert.equal(companies.length, 2);
  assert.deepEqual(companies[0], {
    company: "Northwind A/S, Odense",
    city: "Odense C",
    categories: {
      all_employees: { count: 50, index: 104.5 },
      eng: { count: 12, index: 112 },
    },
  });
  assert.deepEqual(companies[1].categories, {});
});

test("salary-import fallback skips prose-only files and CLI writes valid JSON atomically", () => {
  const prose = importer.parseRowsToCompanies([
    ["Notes"],
    ["This report describes how a company sets pay."],
  ]);
  assert.equal(prose.companies.length, 0);
  assert.equal(prose.warnings.length, 1);

  const dir = makeTempDir("pk-sal-imp-");
  try {
    const tsvPath = path.join(dir, "salaries.tsv");
    const outPath = path.join(dir, "out.json");
    fs.writeFileSync(
      tsvPath,
      "\uFEFFPreamble line\nCompany\tCity\tCount\tIndex\tStaff ID\nAcme Ltd\tLondon\t30\t106.4\t991\n",
      "utf8"
    );
    execFileSync(
      process.execPath,
      [
        IMPORT_BIN,
        tsvPath,
        "--output",
        outPath,
        "--source",
        "Survey 2026",
        "--baseline",
        "100",
        "--baseline-desc",
        "100 = median",
      ],
      { encoding: "utf8" }
    );
    const data = JSON.parse(fs.readFileSync(outPath, "utf8"));
    assert.equal(data.metadata.source, "Survey 2026");
    assert.equal(data.metadata.index_baseline, 100);
    assert.equal(data.metadata.baseline_description, "100 = median");
    assert.deepEqual(data.companies, [
      {
        company: "Acme Ltd",
        city: "London",
        categories: { all_employees: { count: 30, index: 106.4 } },
      },
    ]);
    assert.deepEqual(lookup.collectValidationIssues(data).errors, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("salary-import detects semicolon delimiter when specified or inferred", () => {
  const text = "Company;City;Count;Index\nBeta GmbH;Berlin;20;101,5\n";
  assert.equal(importer.detectDelimiter(text, "salaries.csv"), ";");
  assert.equal(importer.detectDelimiter(text, "salaries.csv", "tab"), "\t");
  const rows = importer.parseDelimitedRows(text, ";");
  const { companies } = importer.parseRowsToCompanies(rows);
  assert.equal(companies[0].categories.all_employees.index, 101.5);
});
