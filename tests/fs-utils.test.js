"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  daysBetweenIso,
  folderName,
  isInsideDir,
  isInsideTempDir,
  normalizeText,
  parseCsvRows,
  parseIsoDate,
  readCsvObjects,
  sanitizeTrackerNote,
  writeFileAtomic,
} = require("../tools/lib/fs-utils");

test("parseIsoDate accepts valid YYYY-MM-DD and rejects invalid dates", () => {
  assert.equal(parseIsoDate("2026-02-28"), "2026-02-28");
  assert.equal(parseIsoDate(" 2026-12-29 "), "2026-12-29");
  assert.equal(parseIsoDate("2026-02-29"), null);
  assert.equal(parseIsoDate("29-12-2026"), null);
  assert.equal(parseIsoDate("ASAP"), null);
  assert.equal(parseIsoDate(null), null);
});

test("daysBetweenIso calculates exact UTC day deltas", () => {
  assert.equal(daysBetweenIso("2026-12-20", "2026-12-29"), 9);
  assert.equal(daysBetweenIso("2026-12-30", "2026-12-29"), -1);
  assert.equal(daysBetweenIso("bad", "2026-12-29"), null);
});

test("normalizeText keeps C++ and C# distinct and preserves Unicode", () => {
  assert.notEqual(normalizeText("C++ Engineer"), normalizeText("C# Engineer"));
  assert.notEqual(normalizeText("C Engineer"), normalizeText("C++ Engineer"));
  assert.equal(normalizeText("Acme Corp."), "acmecorp");
});

test("folderName produces safe single path components", () => {
  assert.equal(folderName("Novo Nordisk A/S", "ML Engineer (Intern)"), "novo_nordisk_as_ml_engineer_intern");
  assert.equal(folderName("../../../etc", "passwd"), "etc_passwd");
  assert.equal(folderName("!!!", "---"), "");
});

test("parseCsvRows handles quoted commas, escaped quotes, and BOM", () => {
  const rows = parseCsvRows('\uFEFFdate,company,notes\r\n2026-01-01,"Acme, Inc.","said ""hi"""\n');
  assert.deepEqual(rows, [
    ["date", "company", "notes"],
    ["2026-01-01", "Acme, Inc.", 'said "hi"'],
  ]);
});

test("readCsvObjects rejects non-UTF-8 files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pk-fs-"));
  const file = path.join(dir, "bad.csv");
  try {
    fs.writeFileSync(file, Buffer.from([0x63, 0x6f, 0x6d, 0x70, 0x0a, 0xff, 0xfe]));
    assert.throws(() => readCsvObjects(file), /UTF-8/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sanitizeTrackerNote removes commas, quotes, and newlines", () => {
  assert.equal(sanitizeTrackerNote('rejected, "no\nfeedback"'), "rejected no feedback");
});

test("writeFileAtomic writes cleanly and leaves no temp file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pk-atomic-"));
  const target = path.join(dir, "out.txt");
  try {
    writeFileAtomic(target, "hello");
    writeFileAtomic(target, "updated");
    assert.equal(fs.readFileSync(target, "utf8"), "updated");
    assert.deepEqual(fs.readdirSync(dir), ["out.txt"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("isInsideDir and isInsideTempDir resolve non-existing leaf paths safely", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "pk-dir-"));
  try {
    assert.equal(isInsideDir(path.join(base, "a", "b.txt"), base), true);
    assert.equal(isInsideDir(path.join(base, "..", "escape.txt"), base), false);
    assert.equal(isInsideTempDir(path.join(base, "nested.txt")), true);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
