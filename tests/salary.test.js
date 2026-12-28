/**
 * [INPUT]: depends on node:assert/strict, node:child_process, node:fs, node:os, node:path, node:test, node:zlib, ../tools/salary-lookup, ../tools/salary-import, ../tools/lib/xlsx-reader
 * [OUTPUT]: unit and CLI tests covering fuzzy matching, validation, privacy footnotes, CSV/TSV/XLSX import, zip safety, and localized numbers
 * [POS]: verification suite for tools/salary-lookup.js, tools/salary-import.js, and tools/lib/xlsx-reader.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const zlib = require("node:zlib");

const lookup = require("../tools/salary-lookup");
const importer = require("../tools/salary-import");
const xlsxReader = require("../tools/lib/xlsx-reader");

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

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const method = entry.method ?? 8;
    const flags = entry.flags ?? 0;
    const compressed = method === 8 ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const crc = crc32(rawBuf);
    const declaredUncomp = entry.uncompSize ?? rawBuf.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(declaredUncomp, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(declaredUncomp, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function buildMinimalXlsx(sheets, sharedStrings = []) {
  const entries = [
    {
      name: "[Content_Types].xml",
      method: 0,
      data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    },
    {
      name: "xl/workbook.xml",
      data:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><x:sheets>' +
        sheets.map((s, i) => `<x:sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
        "</x:sheets></x:workbook>",
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data:
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets
          .map(
            (s, i) =>
              `<Relationship Id="rId${i + 1}" Target="${s.target || `worksheets/sheet${i + 1}.xml`}"/>`
          )
          .join("") +
        "</Relationships>",
    },
  ];
  if (sharedStrings.length > 0) {
    entries.push({
      name: "xl/sharedStrings.xml",
      data:
        '<?xml version="1.0" encoding="UTF-8"?><sst>' +
        sharedStrings.map((s) => (s.startsWith("<si>") ? s : `<si><t>${s}</t></si>`)).join("") +
        "</sst>",
    });
  }
  sheets.forEach((s, i) => {
    const target = (s.target || `worksheets/sheet${i + 1}.xml`).replace(/^\/?xl\//, "");
    entries.push({
      name: `xl/${target}`,
      method: s.method ?? 8,
      data: s.xml,
    });
  });
  return buildZip(entries);
}

test("xlsx-reader parses sharedStrings, inlineStr, str, numbers, booleans, entities, sparse cells, and multi-sheet", () => {
  assert.equal(xlsxReader.colLettersToIndex("A"), 0);
  assert.equal(xlsxReader.colLettersToIndex("C"), 2);
  assert.equal(xlsxReader.colLettersToIndex("AA"), 26);

  const buf = buildMinimalXlsx(
    [
      {
        name: "R&amp;D",
        method: 0,
        xml:
          '<worksheet><sheetData>' +
          '<row r="1">' +
          '<c r="A1" t="s"><v>0</v></c>' +
          '<c r="C1" t="inlineStr"><is><t xml:space="preserve">Inline &lt;ok&gt; &amp; &quot;quoted&quot;</t></is></c>' +
          "</row>" +
          '<row r="2">' +
          '<c r="A2" t="str"><v>Formula &apos;Text&apos;</v></c>' +
          '<c r="AA2" t="b"><v>1</v></c>' +
          "</row>" +
          '<row r="5">' +
          '<c r="B5" t="b"><v>0</v></c>' +
          '<c r="C5"><f>100+4.5</f><v>104.5</v></c>' +
          "</row>" +
          "</sheetData></worksheet>",
      },
      {
        name: "Extra",
        target: "/xl/worksheets/sheet2.xml",
        xml:
          '<worksheet><sheetData>' +
          '<row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1" t="s"><v>2</v></c></row>' +
          "</sheetData></worksheet>",
      },
    ],
    [
      "<si><r><t>Nordic </t></r><r><t>&amp; Co</t></r><rPh><t>skip-ruby</t></rPh></si>",
      "<si><t><![CDATA[Raw <tag> & text]]></t></si>",
      "<si><t>&#xD8;rsted &#248;</t></si>",
    ]
  );

  const { sheets } = xlsxReader.readXlsx(buf);
  assert.equal(sheets.length, 2);
  assert.equal(sheets[0].name, "R&D");
  assert.equal(sheets[0].rows.length, 5);
  assert.deepEqual(sheets[0].rows[0], ["Nordic & Co", "", 'Inline <ok> & "quoted"']);
  assert.equal(sheets[0].rows[1][0], "Formula 'Text'");
  assert.equal(sheets[0].rows[1][26], "TRUE");
  assert.equal(sheets[0].rows[1].length, 27);
  assert.deepEqual(sheets[0].rows[2], []);
  assert.deepEqual(sheets[0].rows[3], []);
  assert.deepEqual(sheets[0].rows[4], ["", "FALSE", "104.5"]);
  assert.equal(sheets[1].name, "Extra");
  assert.deepEqual(sheets[1].rows[0], ["Raw <tag> & text", "Ørsted ø"]);
});

test("xlsx-reader rejects encrypted, corrupt, traversal, entry-cap, and zip-bomb archives", () => {
  assert.throws(() => xlsxReader.readXlsx(Buffer.from("not a zip")), /too small|end-of-central/);
  assert.throws(
    () => xlsxReader.readXlsx(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])),
    /Encrypted \.xlsx or legacy \.xls/
  );

  const encrypted = buildZip([{ name: "xl/workbook.xml", data: "<workbook/>", flags: 1 }]);
  assert.throws(() => xlsxReader.readXlsx(encrypted), /Encrypted/);

  const noWorkbook = buildZip([{ name: "other.xml", data: "<ok/>" }]);
  assert.throws(() => xlsxReader.readXlsx(noWorkbook), /missing xl\/workbook\.xml/);

  const traversal = buildZip([{ name: "../evil.xml", data: "<bad/>" }]);
  assert.throws(() => xlsxReader.readXlsx(traversal), /path traversal/);

  const tooMany = buildZip(
    Array.from({ length: xlsxReader.MAX_ENTRIES + 1 }, (_, i) => ({ name: `f${i}.xml`, data: "<x/>" }))
  );
  assert.throws(() => xlsxReader.readXlsx(tooMany), /entries exceeds limit/);

  // Zip bomb with a lying central directory / local uncompressed size (10 bytes declared, 100 KB actual).
  const bigXml = `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${"A".repeat(100_000)}</t></is></c></row></sheetData></worksheet>`;
  const bomb = buildZip([
    { name: "xl/workbook.xml", data: '<workbook><sheets><sheet name="S1" r:id="rId1"/></sheets></workbook>' },
    { name: "xl/_rels/workbook.xml.rels", data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: "xl/worksheets/sheet1.xml", data: bigXml, uncompSize: 10 },
  ]);
  assert.throws(() => xlsxReader.readXlsx(bomb, { maxEntryBytes: 4096 }), /exceeds max uncompressed size/);

  const hugeRef = buildMinimalXlsx([
    {
      name: "Bad",
      xml: '<worksheet><sheetData><row r="1"><c r="ZZZZ999"><v>1</v></c></row></sheetData></worksheet>',
    },
  ]);
  assert.throws(() => xlsxReader.readXlsx(hugeRef), /exceeds limit/);

  const badSharedIdx = buildMinimalXlsx(
    [
      {
        name: "BadIdx",
        xml: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>9</v></c></row></sheetData></worksheet>',
      },
    ],
    ["<si><t>Only one</t></si>"]
  );
  assert.throws(() => xlsxReader.readXlsx(badSharedIdx), /out of bounds/);
});

test("salary-import CLI converts multi-sheet .xlsx (and magic-detected extensionless file) to salary-data.json", () => {
  const dir = makeTempDir("pk-sal-xlsx-");
  try {
    const xlsxBuf = buildMinimalXlsx(
      [
        {
          name: "Combined",
          xml:
            '<worksheet><sheetData>' +
            '<row r="1"><c r="A1" t="inlineStr"><is><t>Benchmark Export</t></is></c></row>' +
            '<row r="2">' +
            '<c r="A2" t="s"><v>0</v></c>' +
            '<c r="B2" t="s"><v>1</v></c>' +
            '<c r="C2" t="s"><v>2</v></c>' +
            "</row>" +
            '<row r="3">' +
            '<c r="A3" t="inlineStr"><is><t>Northwind A/S, Odense,Odense C</t></is></c>' +
            '<c r="B3"><v>50</v></c>' +
            '<c r="C3"><v>104.5</v></c>' +
            "</row>" +
            "</sheetData></worksheet>",
        },
        {
          name: "Regional",
          xml:
            '<worksheet><sheetData>' +
            '<row r="1">' +
            '<c r="A1" t="inlineStr"><is><t>Company</t></is></c>' +
            '<c r="B1" t="inlineStr"><is><t>City</t></is></c>' +
            '<c r="C1" t="inlineStr"><is><t>Eng Count</t></is></c>' +
            '<c r="D1" t="inlineStr"><is><t>Eng Index</t></is></c>' +
            "</row>" +
            '<row r="2">' +
            '<c r="A2" t="s"><v>3</v></c>' +
            '<c r="B2" t="inlineStr"><is><t>Berlin</t></is></c>' +
            '<c r="C2"><v>12</v></c>' +
            '<c r="D2" t="inlineStr"><is><t>108,2</t></is></c>' +
            "</row>" +
            "</sheetData></worksheet>",
        },
        {
          name: "Empty",
          xml: "<worksheet><sheetData/></worksheet>",
        },
      ],
      [
        "<si><t>Company and City</t></si>",
        "<si><t>Count</t></si>",
        "<si><t>Index</t></si>",
        "<si><t>Helios GmbH</t></si>",
      ]
    );

    const xlsxPath = path.join(dir, "salary.xlsx");
    const magicPath = path.join(dir, "upload.bin");
    const outPath = path.join(dir, "salary-data.json");
    fs.writeFileSync(xlsxPath, xlsxBuf);
    fs.writeFileSync(magicPath, xlsxBuf);

    execFileSync(
      process.execPath,
      [IMPORT_BIN, xlsxPath, "--output", outPath, "--source", "XLSX Survey"],
      { encoding: "utf8" }
    );
    const data = JSON.parse(fs.readFileSync(outPath, "utf8"));
    assert.equal(data.metadata.source, "XLSX Survey");
    assert.deepEqual(data.companies, [
      {
        company: "Northwind A/S, Odense",
        city: "Odense C",
        categories: { all_employees: { count: 50, index: 104.5 } },
      },
      {
        company: "Helios GmbH",
        city: "Berlin",
        categories: { eng: { count: 12, index: 108.2 } },
      },
    ]);
    assert.deepEqual(lookup.collectValidationIssues(data).errors, []);

    const outMagic = path.join(dir, "from-magic.json");
    execFileSync(process.execPath, [IMPORT_BIN, magicPath, "--output", outMagic], {
      encoding: "utf8",
    });
    assert.equal(JSON.parse(fs.readFileSync(outMagic, "utf8")).companies.length, 2);

    const badPath = path.join(dir, "broken.xlsx");
    fs.writeFileSync(badPath, "corrupt data");
    const badRes = spawnSync(process.execPath, [IMPORT_BIN, badPath, "--output", outPath], {
      encoding: "utf8",
    });
    assert.equal(badRes.status, 1);
    assert.match(badRes.stderr, /Error: Invalid \.xlsx archive/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
