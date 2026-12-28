"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  applyApproved,
  classifyMessage,
  getStatus,
  normalizeCompany,
  proposeUpdates,
} = require("../tools/email-sync");
const { parseCsvRows, readJsonFile } = require("../tools/lib/fs-utils");

const HEADER =
  "date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source,deadline";
const CLI_PATH = path.resolve(__dirname, "../tools/email-sync.js");

function makeWorkspace(rows) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pk-email-sync-"));
  const jobSearch = path.join(root, "job-search");
  fs.mkdirSync(jobSearch, { recursive: true });
  fs.writeFileSync(
    path.join(jobSearch, "applications.csv"),
    [HEADER, ...rows].join("\n") + "\n",
    "utf8"
  );
  return root;
}

test("normalizeCompany strips legal suffixes and punctuation", () => {
  assert.equal(normalizeCompany("Acme, Inc."), "acme");
  assert.equal(normalizeCompany("Novo Nordisk A/S"), "novonordisk");
  assert.equal(normalizeCompany("Acme India Pvt Ltd"), "acme");
});

test("classifyMessage classifies conservatively from subject or opening lines only", () => {
  assert.equal(
    classifyMessage({
      subject: "Thanks for applying to Acme",
      body: "We've received your application and will review it soon.",
    }).signal,
    "ack"
  );

  // Higher-priority rejection in opening overrides ack phrasing in subject.
  assert.equal(
    classifyMessage({
      subject: "Thank you for applying",
      body: "Hello,\nUnfortunately, we are moving forward with other candidates.",
    }).signal,
    "rejection"
  );

  const assessment = classifyMessage({
    subject: "Next step",
    body: "Please complete your online assessment on HackerRank.",
  });
  assert.equal(assessment.signal, "assessment");
  assert.equal(assessment.proposed_status, "interview");

  const interview = classifyMessage({
    subject: "Phone screen with Acme",
    body: "We would like to schedule a call this week.",
  });
  assert.equal(interview.signal, "interview");
  assert.equal(interview.proposed_status, "interview");
  assert.equal(interview.stage_hint, "Phone screen");

  // Offer must never map to hired or offer_declined.
  const offer = classifyMessage({
    subject: "Formal offer letter - SWE Intern",
    body: "We are pleased to offer you the role. Reply to accept or decline.",
  });
  assert.equal(offer.signal, "offer");
  assert.equal(offer.proposed_status, "offer");
  assert.equal(offer.needs_decision, true);

  // Signal deep in a quoted/forwarded thread or footer is ignored.
  assert.equal(
    classifyMessage({
      subject: "Weekly tech digest",
      body: [
        "Hi there,",
        "Here are this week's engineering stories.",
        "--- Forwarded message ---",
        "We are pleased to offer you a position.",
      ].join("\n"),
    }),
    null
  );
});

test("proposeUpdates handles idempotency, conflicts, unmatched, ambiguity, legacy finals, and stale check", () => {
  const root = makeWorkspace([
    "2026-12-10,Acme Corp,SaaS,SWE Intern,intern,portal,drafted,,80,initial draft,cv_a.pdf,,https://acme.test/1,2027-01-15",
    "2026-11-01,OldCo,Fintech,Backend Intern,intern,portal,applied,,72,submitted,cv_b.pdf,,https://oldco.test/1,2026-12-30",
    "2026-11-15,FinalCo,AI,ML Intern,intern,portal,no response,,65,quiet,cv_c.pdf,,https://finalco.test/1,",
    "2026-12-01,ClashCo,Cloud,Dev Intern,intern,portal,applied,,75,note,cv_d.pdf,,https://clash.test/1,",
    "2026-12-05,TwinCo,Data,Data Intern,intern,portal,applied,,70,,cv_e.pdf,,https://twin.test/1,",
    "2026-12-05,TwinCo,Data,Analytics Intern,intern,portal,applied,,70,,cv_f.pdf,,https://twin.test/2,",
    "2026-10-01,RejectedCo,Dev,SWE,full_time,portal,rejected,,60,,cv_g.pdf,,https://rej.test/1,",
  ]);
  try {
    const status = getStatus(root);
    assert.equal(status.tracker_exists, true);
    assert.equal(status.open_count, 5);
    assert.equal(status.drafted_count, 1);
    assert.equal(status.final_count, 2); // no response + rejected

    const messages = [
      {
        id: "m-ack",
        from: "Acme Recruiting <jobs@acme.com>",
        subject: "Application received",
        body: "We've received your application for SWE Intern.",
        date: "2026-12-12",
      },
      {
        id: "m-clash-offer",
        from: "hr@clashco.com",
        subject: "Offer letter",
        body: "We are pleased to offer you the Dev Intern position.",
        date: "2026-12-20",
      },
      {
        id: "m-clash-rej",
        from: "hr@clashco.com",
        subject: "Update on your application",
        body: "We are moving forward with other candidates.",
        date: "2026-12-21",
      },
      {
        id: "m-final-contradict",
        from: "hr@rejectedco.com",
        subject: "Interview invitation",
        body: "We would like to invite you to interview for SWE.",
        date: "2026-12-22",
      },
      {
        id: "m-ambiguous",
        from: "talent@twinco.com",
        subject: "Next steps",
        body: "We would like to schedule a call about your application.",
        date: "2026-12-22",
      },
      {
        id: "m-unmatched",
        from: "hr@unknown-startup.io",
        subject: "Interview invitation",
        body: "We would like to schedule a phone screen.",
        date: "2026-12-22",
      },
      {
        id: "m-final-legacy",
        from: "hr@finalco.com",
        subject: "Offer letter",
        body: "We are pleased to offer you the role.",
        date: "2026-12-22",
      },
    ];

    const plan = proposeUpdates(root, messages, { today: "2026-12-29" });
    // Drafted Acme ack proposed with date fix; nothing written to disk yet.
    assert.equal(plan.proposals.length, 1);
    assert.equal(plan.proposals[0].company, "Acme Corp");
    assert.equal(plan.proposals[0].current_status, "drafted");
    assert.equal(plan.proposals[0].proposed_status, "applied");
    assert.equal(plan.proposals[0].proposed_date, "2026-12-12");
    assert.equal(plan.proposals[0].date_changed, true);

    // Conflicts caught: ClashCo batch contradiction, RejectedCo final contradiction, legacy "no response" FinalCo contradiction.
    assert.equal(plan.conflicts.length, 3);
    // Ambiguous TwinCo + unmatched Unknown go to unmatched.
    assert.equal(plan.unmatched.length, 2);
    assert.ok(plan.unmatched.some((u) => u.reason === "ambiguous"));
    assert.ok(plan.unmatched.some((u) => u.reason === "no_match"));

    // OldCo is 58 days quiet -> stale. Drafted Acme is never flagged stale.
    assert.equal(plan.stale.length, 1);
    assert.equal(plan.stale[0].company, "OldCo");
    assert.equal(plan.stale[0].days_quiet, 58);

    // Zero writes during propose.
    assert.equal(fs.existsSync(path.join(root, "job-search", "email-sync-state.json")), false);

    // Apply approved row and mark processed IDs; second propose skips processed IDs.
    const applied = applyApproved(root, plan.proposals, {
      processedIds: plan.processed_ids,
      today: "2026-12-29",
    });
    assert.equal(applied.written.length, 1);

    const second = proposeUpdates(root, messages, { today: "2026-12-29" });
    assert.equal(second.proposals.length, 0);
    assert.equal(second.unmatched.length, 0);
    assert.equal(second.skipped_processed, 3); // m-ack, m-ambiguous, m-unmatched
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("applyApproved sanitizes CSV notes, fixes drafted date, creates outcome.md, guards hired/offer_declined, preserves unrelated columns/rows", () => {
  const root = makeWorkspace([
    "2026-12-01,Acme Corp,SaaS,SWE Intern,intern,portal,drafted,Alex,85,first draft,cv_acme.pdf,cl_acme.pdf,https://acme.test/1,2027-02-01",
    "2026-12-05,KeepCo,Cloud,SRE Intern,intern,referral,applied,Sam,77,untouched note,cv_keep.pdf,,https://keep.test/1,2027-03-01",
  ]);
  try {
    assert.throws(
      () =>
        applyApproved(root, [
          {
            company: "Acme Corp",
            role: "SWE Intern",
            signal: "offer",
            proposed_status: "hired",
            message_id: "bad-1",
          },
        ]),
      /refuses to write 'hired'/
    );
    assert.throws(
      () =>
        applyApproved(root, [
          {
            company: "Acme Corp",
            role: "SWE Intern",
            signal: "offer",
            proposed_status: "offer_declined",
            message_id: "bad-2",
          },
        ]),
      /refuses to write 'offer_declined'/
    );

    const dirtySubject = 'Re: Acme, "SWE"\nIntern — offer';
    const plan = proposeUpdates(
      root,
      [
        {
          id: "m-offer-dirty",
          from: "HR <hr@acme.com>",
          subject: dirtySubject,
          body: "We are pleased to offer you the SWE Intern position.",
          date: "2026-12-18",
        },
      ],
      { today: "2026-12-29" }
    );
    assert.equal(plan.proposals.length, 1);
    assert.equal(plan.offers_needing_decision.length, 1);
    assert.equal(plan.proposals[0].proposed_status, "offer");
    assert.equal(plan.proposals[0].sanitized_note.includes(","), false);
    assert.equal(plan.proposals[0].sanitized_note.includes('"'), false);
    assert.equal(plan.proposals[0].sanitized_note.includes("\n"), false);

    // User supplies corrected submission date when approving drafted row.
    const approved = [{ ...plan.proposals[0], submission_date: "2026-12-03" }];
    const result = applyApproved(root, approved, {
      processedIds: plan.processed_ids,
      today: "2026-12-29",
    });
    assert.equal(result.written.length, 1);

    // Re-running applyApproved with the exact same approved payload is idempotent.
    const rerun = applyApproved(root, approved, { today: "2026-12-29" });
    assert.equal(rerun.written.length, 0);
    assert.equal(rerun.skipped[0].reason, "already_processed");

    const csvText = fs.readFileSync(path.join(root, "job-search", "applications.csv"), "utf8");
    const rows = parseCsvRows(csvText);
    assert.equal(rows.length, 3);
    // Header + 2 rows, all exactly 14 columns (no shift from commas/newlines/quotes!).
    assert.equal(rows[1].length, 14);
    assert.equal(rows[1][0], "2026-12-03"); // drafted date fixed to user-supplied date
    assert.equal(rows[1][6], "offer");
    assert.equal(rows[1][10], "cv_acme.pdf");
    assert.equal(rows[1][11], "cl_acme.pdf");
    assert.equal(rows[1][12], "https://acme.test/1");
    assert.equal(rows[1][13], "2027-02-01"); // deadline preserved!
    assert.equal(rows[2].join(","), "2026-12-05,KeepCo,Cloud,SRE Intern,intern,referral,applied,Sam,77,untouched note,cv_keep.pdf,,https://keep.test/1,2027-03-01");

    const outcomePath = path.join(
      root,
      "job-search",
      "documents",
      "applications",
      "acme_corp_swe_intern",
      "outcome.md"
    );
    assert.equal(fs.existsSync(outcomePath), true);
    const outcomeText = fs.readFileSync(outcomePath, "utf8");
    assert.match(outcomeText, /- \[x\] Offer received \(2026-12-18\)/);
    assert.match(outcomeText, /2026-12-29 \(via email-sync\): Offer extended/);

    const state = readJsonFile(path.join(root, "job-search", "email-sync-state.json"));
    assert.equal(state.last_sync, "2026-12-29");
    assert.deepEqual(state.processed_message_ids, ["m-offer-dirty"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("CLI status/propose/apply round-trip", () => {
  const root = makeWorkspace([
    "2026-12-01,Beta Labs,SaaS,Frontend Intern,intern,portal,applied,,78,,cv_b.pdf,,https://beta.test/1,",
  ]);
  const msgFile = path.join(root, "msgs.json");
  const approvedFile = path.join(root, "approved.json");
  try {
    fs.writeFileSync(
      msgFile,
      JSON.stringify([
        {
          id: "cli-1",
          from: "hr@betalabs.com",
          subject: "Interview update",
          body: "We regret to inform you that we are unable to proceed.",
          date: "2026-12-25",
        },
      ])
    );

    const statusOut = JSON.parse(
      execFileSync(process.execPath, [CLI_PATH, "status", "--root", root], { encoding: "utf8" })
    );
    assert.equal(statusOut.open_count, 1);

    const propOut = JSON.parse(
      execFileSync(
        process.execPath,
        [CLI_PATH, "propose", "--root", root, "--messages", msgFile, "--today", "2026-12-29"],
        { encoding: "utf8" }
      )
    );
    assert.equal(propOut.proposals.length, 1);
    assert.equal(propOut.proposals[0].proposed_status, "rejected");

    fs.writeFileSync(
      approvedFile,
      JSON.stringify({ approved: propOut.proposals, processed_ids: propOut.processed_ids })
    );
    const applyOut = JSON.parse(
      execFileSync(
        process.execPath,
        [CLI_PATH, "apply", "--root", root, "--approved", approvedFile, "--today", "2026-12-29"],
        { encoding: "utf8" }
      )
    );
    assert.equal(applyOut.written.length, 1);

    const outcomePath = path.join(
      root,
      "job-search",
      "documents",
      "applications",
      "beta_labs_frontend_intern",
      "outcome.md"
    );
    const outcomeText = fs.readFileSync(outcomePath, "utf8");
    assert.match(outcomeText, /\*\*Status:\*\* rejected/);
    assert.match(outcomeText, /\*\*Date resolved:\*\* 2026-12-25/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
