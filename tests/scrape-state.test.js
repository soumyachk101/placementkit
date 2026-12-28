"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { countHistory, loadSeenState, selectCandidates, storeJobs } = require("../tools/scrape-state");

test("selectCandidates deduplicates seen URLs, tracker pairs, accents, and batch dupes", () => {
  const seen = {
    "acme_ml-engineer": { company: "Acme", title: "ML Engineer", url: "https://example.com/1" },
  };
  const tracker = new Set(["beta\0backendintern"]);
  const jobs = [
    { company: "Acme", title: "ML Engineer", url: "https://example.com/1/" },
    { company: "Beta", title: "Backend Intern", url: "https://example.com/2" },
    { company: "Gamma", title: "Développeur Python", url: "https://example.com/3" },
    { company: "Gamma", title: "Developpeur Python", url: "https://example.com/4" },
    { company: null, title: "Mystery Role", url: "https://example.com/5" },
    { company: "Bad", title: "", url: "ftp://bad" },
  ];
  const { selected, counts } = selectCandidates(jobs, seen, tracker, false);
  assert.equal(selected.length, 2);
  assert.equal(counts.already_seen, 1);
  assert.equal(counts.already_applied, 1);
  assert.equal(counts.repeated_in_batch, 1);
  assert.equal(counts.invalid.length, 1);
});

test("storeJobs writes atomically and countHistory falls back to URL host", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pk-scrape-"));
  const statePath = path.join(dir, "seen-jobs.json");
  const trackerPath = path.join(dir, "applications.csv");
  try {
    const res = storeJobs(statePath, trackerPath, [
      {
        company: "Acme",
        title: "Frontend Intern",
        url: "https://jobs.acme.dev/1",
        first_seen: "2026-12-29",
        posted_date: "2026-12-25",
        deadline: null,
        fit: "high",
        status: "new",
        portal: "wellfound",
        source: "websearch",
      },
      {
        company: "Legacy",
        title: "SWE Intern",
        url: "https://sub.example.com/2",
        first_seen: "2026-12-20",
        posted_date: null,
        deadline: null,
        fit: "medium",
        status: "new",
        portal: "",
        source: "websearch",
      },
    ]);
    assert.equal(res.added.length, 2);
    const { seen } = loadSeenState(statePath);
    assert.equal(countHistory(seen, "wellfound", "wellfound.com").prior_entries, 1);
    assert.equal(countHistory(seen, "legacy-board", "example.com").prior_entries, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
