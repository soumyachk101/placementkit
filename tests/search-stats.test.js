/**
 * [INPUT]: depends on node:assert/strict, node:child_process, node:fs, node:os, node:path, node:test, ../tools/search-stats
 * [OUTPUT]: privacy and aggregation tests verifying name-free counts, fixed-string notes, and days_to_hire logic
 * [POS]: verification suite for tools/search-stats.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { collectStats } = require("../tools/search-stats");

const STATS_BIN = path.join(__dirname, "..", "tools", "search-stats.js");

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pk-stats-"));
  fs.mkdirSync(path.join(root, "job-search", "documents", "applications"), { recursive: true });
  return root;
}

test("search-stats returns fixed-string notes and nulls when files are missing", () => {
  const root = makeWorkspace();
  try {
    const stats = collectStats(root, "2026-04-01");
    assert.deepEqual(stats, {
      postings_scanned: null,
      postings_scored: null,
      portals_used: null,
      applications: null,
      interviews: null,
      offers: null,
      hired: null,
      days_to_hire: null,
      days_basis: null,
      notes: ["no scrape history found", "no application tracker found"],
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("search-stats aggregates totals and days_to_hire without leaking identifying data", () => {
  const root = makeWorkspace();
  try {
    fs.writeFileSync(
      path.join(root, "job-search", "seen-jobs.json"),
      JSON.stringify({
        seen: {
          "secretcorp_staff-engineer": {
            portal: "SecretBoard",
            rank_score: 88,
            first_seen: "2026-01-01T10:00:00Z",
            url: "https://secret.example.com/jobs/1",
          },
          "stealthinc_ml-intern": {
            portal: "AnotherPortal",
            first_seen: "2026-01-05",
          },
          "stealthinc_backend-intern": {
            portal: "SecretBoard",
            rank_score: 72,
            first_seen: "2026-01-08",
          },
        },
      }),
      "utf8"
    );

    fs.writeFileSync(
      path.join(root, "job-search", "applications.csv"),
      [
        "date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source,deadline",
        "2026-01-10,SecretCorp,Security,Staff Engineer,full_time,SecretBoard,hired,Alice,9,great,,,https://secret.example.com/1,",
        "2026-01-12,StealthInc,AI,ML Intern,internship,AnotherPortal,rejected,Bob,7,no,,,https://stealth.example.com/2,",
      ].join("\n"),
      "utf8"
    );

    const hiredDir = path.join(
      root,
      "job-search",
      "documents",
      "applications",
      "secretcorp_staff_engineer"
    );
    fs.mkdirSync(hiredDir, { recursive: true });
    fs.writeFileSync(
      path.join(hiredDir, "outcome.md"),
      "**Status:** hired\n**Date resolved:** 2026-02-15\n## Interview stages reached\n- [x] Final round\n",
      "utf8"
    );

    const out = execFileSync(process.execPath, [STATS_BIN, "--root", root], { encoding: "utf8" });
    const stats = JSON.parse(out);
    assert.equal(stats.postings_scanned, 3);
    assert.equal(stats.postings_scored, 2);
    assert.equal(stats.portals_used, 2);
    assert.equal(stats.applications, 2);
    assert.equal(stats.interviews, 1);
    assert.equal(stats.offers, 1);
    assert.equal(stats.hired, 1);
    assert.equal(stats.days_to_hire, 45);
    assert.equal(stats.days_basis, "hire");
    assert.deepEqual(stats.notes, []);

    for (const forbidden of [
      "SecretCorp",
      "StealthInc",
      "Staff Engineer",
      "SecretBoard",
      "AnotherPortal",
      "secret.example.com",
      root,
    ]) {
      assert.equal(out.includes(forbidden), false, `must not leak ${forbidden}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("search-stats never leaks error strings or paths on corrupt inputs", () => {
  const root = makeWorkspace();
  try {
    fs.writeFileSync(path.join(root, "job-search", "seen-jobs.json"), "{bad_secret_company", "utf8");
    fs.writeFileSync(
      path.join(root, "job-search", "applications.csv"),
      Buffer.from("SecretCompany\n\xff\xfe")
    );

    const stats = collectStats(root, "2026-04-01");
    const serialized = JSON.stringify(stats);
    assert.deepEqual(stats.notes, [
      "scrape history could not be read",
      "application data could not be read",
    ]);
    assert.equal(serialized.includes("SecretCompany"), false);
    assert.equal(serialized.includes("bad_secret_company"), false);
    assert.equal(serialized.includes(root), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("search-stats uses today basis when not yet hired and ignores future hire dates", () => {
  const root = makeWorkspace();
  try {
    fs.writeFileSync(
      path.join(root, "job-search", "applications.csv"),
      [
        "date,company,role,status",
        "2026-03-01,Alpha,Intern,hired",
      ].join("\n"),
      "utf8"
    );
    const dir = path.join(root, "job-search", "documents", "applications", "alpha_intern");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "outcome.md"), "**Date resolved:** 2026-12-30\n", "utf8");

    const stats = collectStats(root, "2026-03-11");
    assert.equal(stats.days_to_hire, 10);
    assert.equal(stats.days_basis, "today");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
