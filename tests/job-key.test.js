"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { auditState, isCanonical, makeKey, slugify } = require("../tools/job-key");

test("slugify folds Latin specials and keeps C++ / C# distinct", () => {
  assert.equal(slugify("Ørsted A/S"), "orsted-a-s");
  assert.equal(slugify("Mærsk"), "maersk");
  assert.equal(slugify("C++ Dev"), "cplus-dev".replace("cplus", "cplusplus"));
  assert.notEqual(slugify("C# Dev"), slugify("C Dev"));
});

test("makeKey handles long titles, non-Latin scripts, and missing company", () => {
  const longA = makeKey("Acme", "Senior Full Stack Distributed Systems Platform Engineer For Payments Team Alpha");
  const longB = makeKey("Acme", "Senior Full Stack Distributed Systems Platform Engineer For Payments Team Beta");
  assert.equal(isCanonical(longA), true);
  assert.notEqual(longA, longB);

  const nonLatin1 = makeKey("Сбер AI", "Программист 1С", "https://jobs.example/123456");
  const nonLatin2 = makeKey("Яндекс AI", "Аналитик 1С", "https://jobs.example/789012");
  assert.equal(isCanonical(nonLatin1), true);
  assert.notEqual(nonLatin1, nonLatin2);
  assert.match(makeKey("", "Intern", "https://x.test/1"), /^unknown-company_/);
});

test("auditState detects drift and migrates idempotently with backup", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pk-key-"));
  const file = path.join(dir, "seen-jobs.json");
  try {
    fs.writeFileSync(
      file,
      JSON.stringify({
        seen: {
          "acme_old-slug": { company: "Acme", title: "ML Engineer", url: "https://example.com/1" },
        },
      })
    );
    const before = auditState(file, false);
    assert.equal(before.report.keys_not_matching_current_rule, 1);

    const migrated = auditState(file, true);
    assert.equal(migrated.report.migrated.length, 1);
    assert.equal(fs.existsSync(migrated.report.backup), true);

    const after = auditState(file, true);
    assert.equal(after.report.migrated.length, 0);
    assert.equal(after.report.keys_not_matching_current_rule, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
