"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  applyResults,
  companyKey,
  computeOverallScore,
  listCandidates,
  sweepDeadlines,
  verdictBand,
} = require("../tools/rank-state");

test("computeOverallScore rounds exact decimal weights half-up", () => {
  // 60*0.30 + 58*0.25 + 60*0.15 + 60*0.30 = 18 + 14.5 + 9 + 18 = 59.5 -> 60 (Good Fit)
  assert.equal(computeOverallScore({ technical: 60, experience: 58, behavioral: 60, career: 60 }), 60);
  // 50*0.30 + 50*0.25 + 100*0.15 + 60*0.30 = 15 + 12.5 + 15 + 18 = 60.5 -> 61
  assert.equal(computeOverallScore({ technical: 50, experience: 50, behavioral: 100, career: 60 }), 61);
  assert.equal(computeOverallScore({ technical: 75, experience: 75, behavioral: 75, career: 75 }), 75);
  assert.equal(verdictBand(59), "Moderate Fit");
  assert.equal(verdictBand(60), "Good Fit");
  assert.equal(verdictBand(75), "Strong Fit");
  // Binary float trap: 0.3*50 + 0.25*70 + 0.15*60 + 0.3*60 = 15+17.5+9+18 = 59.5 -> 60
  assert.equal(computeOverallScore({ technical: 50, experience: 70, behavioral: 60, career: 60 }), 60);
});

test("companyKey strips legal forms and trailing country names", () => {
  assert.equal(companyKey("Acme India Pvt Ltd"), "acme");
  assert.equal(companyKey("Novo Nordisk A/S"), "novonordisk");
  assert.equal(companyKey("Group"), "group");
});

test("rank workflow: candidates, apply, vetoes, retry floor, and sweep", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pk-rank-"));
  const statePath = path.join(dir, "seen-jobs.json");
  const trackerPath = path.join(dir, "applications.csv");
  try {
    fs.writeFileSync(
      trackerPath,
      "date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source,deadline\n" +
        "2026-10-01,Acme Pvt Ltd,SaaS,Old Role,intern,portal,rejected,,50,,,,,\n"
    );
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        seen: {
          acme_swe: { company: "Acme", title: "SWE Intern", url: "https://a.test/1", fit: "high", status: "new", deadline: "2026-12-31", location: "Remote" },
          beta_blocked: { company: "Beta", title: "Data Intern", url: "https://b.test/2", fit: "medium", status: "new", deadline: null },
          gamma_veto: { company: "Gamma", title: "Dev", url: "https://c.test/3", fit: "low", status: "new", deadline: null },
          delta_old: { company: "Delta", title: "Old", url: "https://d.test/4", fit: "high", status: "ranked", deadline: "2026-12-01", rank_score: 80 },
          eps_bad: { company: "Eps", title: "Bad Date", url: "https://e.test/5", fit: "low", status: "ranked", deadline: "ASAP", portal: "unstop" },
        },
      })
    );

    const cand = listCandidates(statePath, trackerPath, { limit: 10 });
    assert.equal(cand.selected[0].key, "acme_swe");
    assert.equal(cand.selected[0].prior_outcome.status, "rejected");

    const day0 = Date.parse("2026-12-26T00:00:00Z");
    const day3 = Date.parse("2026-12-29T00:00:00Z");

    const first = applyResults(
      statePath,
      trackerPath,
      [
        {
          key: "acme_swe",
          status: "scored",
          scores: { technical: 80, experience: 80, behavioral: 70, career: 85 },
          location_verdict: "PASS",
          language_gate: "PASS",
          deadline: null,
          strengths: ["React match"],
          gaps: ["Docker"],
          guard: "posting_guard: clean",
        },
        { key: "beta_blocked", status: "unreachable", fetch_error: "403" },
        {
          key: "gamma_veto",
          status: "scored",
          scores: { technical: 90, experience: 90, behavioral: 90, career: 90 },
          location_verdict: "PASS",
          language_gate: "FAIL",
          language_note: "requires fluent Polish",
        },
      ],
      { today: "2026-12-26", nowMs: day0 }
    );
    assert.equal(first.output.ranked.length, 1);
    assert.equal(first.output.ranked[0].deadline, "2026-12-31");
    assert.equal(first.output.ranked[0].urgent, true);
    assert.equal(first.output.ranked[0].guard, "clean");
    assert.equal(first.output.vetoed.length, 1);
    assert.equal(first.output.unreachable.length, 1);

    // Second attempt same day does not give up; third after 48h does.
    applyResults(statePath, trackerPath, [{ key: "beta_blocked", status: "unreachable", fetch_error: "403" }], { today: "2026-12-26", nowMs: day0 + 3600_000 });
    const third = applyResults(statePath, trackerPath, [{ key: "beta_blocked", status: "unreachable", fetch_error: "login wall" }], { today: "2026-12-29", nowMs: day3 });
    assert.equal(third.output.gave_up.length, 1);

    const sweep = sweepDeadlines(statePath, { today: "2026-12-29", write: true });
    assert.equal(sweep.newly_expired.length, 1);
    assert.equal(sweep.closing_soon.length, 1);
    assert.equal(sweep.unparseable_deadlines.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
