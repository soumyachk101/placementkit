"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { getStatus, markSynced, planSync } = require("../tools/pipeline-sync");
const { readJsonFile } = require("../tools/lib/fs-utils");

const HEADER =
  "date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source,deadline";
const CLI_PATH = path.resolve(__dirname, "../tools/pipeline-sync.js");

function makeWorkspace(seenObj, trackerRows) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pk-pipeline-sync-"));
  const jobSearch = path.join(root, "job-search");
  fs.mkdirSync(jobSearch, { recursive: true });
  if (seenObj !== null) {
    fs.writeFileSync(path.join(jobSearch, "seen-jobs.json"), JSON.stringify(seenObj, null, 2));
  }
  if (trackerRows !== null) {
    fs.writeFileSync(
      path.join(jobSearch, "applications.csv"),
      [HEADER, ...trackerRows].join("\n") + "\n"
    );
  }
  return root;
}

test("empty workspace produces zero side effects and does not request destination creation", () => {
  const root = makeWorkspace({ seen: {} }, []);
  try {
    const plan = planSync(root);
    assert.equal(plan.empty, true);
    assert.equal(plan.should_create_destination, false);
    assert.equal(plan.summary.total, 0);
    assert.equal(fs.existsSync(path.join(root, "job-search", "pipeline-sync-state.json")), false);

    // Expired-only workspace also refuses to ask for destination creation.
    fs.writeFileSync(
      path.join(root, "job-search", "seen-jobs.json"),
      JSON.stringify({
        seen: {
          old_role: { company: "Old", title: "Role", status: "expired", url: "https://old.test/1" },
        },
      })
    );
    const expPlan = planSync(root);
    assert.equal(expPlan.empty, false);
    assert.equal(expPlan.should_create_destination, false);
    assert.equal(expPlan.summary.skip_expired_missing, 1);
    assert.equal(expPlan.summary.create, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("precedence, status normalization, drafted applied_on omission, and filenames-only privacy", () => {
  const root = makeWorkspace(
    {
      seen: {
        acme_swe: {
          company: "Acme",
          title: "SWE Intern",
          url: "https://acme.test/1",
          fit: "high",
          status: "ranked",
          rank_score: 82,
          rank_verdict: "Strong Fit",
          rank_date: "2026-12-10",
          first_seen: "2026-12-08",
          deadline: "2026-12-15",
        },
        low_role: {
          company: "LowCo",
          title: "Intern",
          url: "https://low.test/1",
          fit: "low",
          status: "ranked",
          rank_score: 45,
          rank_verdict: "Moderate Fit",
        },
        exp_tracked: {
          company: "ReviveCo",
          title: "Data Intern",
          url: "https://revive.test/1",
          status: "expired",
          deadline: "2026-12-01",
        },
      },
    },
    [
      // Tracker status + later deadline win over seen-jobs (never min()-reconcile!).
      "2026-12-11,Acme,SaaS,SWE Intern,intern,portal,interview,Jane Secret,82,private salary note,job-search/cv/acme_cv.pdf,/abs/path/acme_cl.pdf,https://acme.test/1,2026-12-30",
      // Legacy space spelling normalized; drafted omits applied_on.
      "2026-12-12,SpaceCo,Cloud,SRE Intern,intern,email,no response,Bob,65,secret notes,cv_space.pdf,,referral,",
      "2026-12-13,DeclineCo,AI,ML Intern,intern,portal,offer declined,,70,,cv_dec.pdf,,https://dec.test/1,",
      "2026-12-14,DraftCo,Dev,FE Intern,intern,portal,drafted,,74,,dir\\draft_cv.pdf,dir/draft_cl.pdf,https://draft.test/1,2027-01-10",
      // Tracker overrides expired seen-jobs entry.
      "2026-12-15,ReviveCo,Data,Data Intern,intern,portal,applied,,68,,cv_rev.pdf,,https://revive.test/1,",
    ]
  );
  try {
    // Write sensitive profile + document content that must never appear in plan output.
    fs.writeFileSync(path.join(root, "job-search", "profile.md"), "TOP_SECRET_PROFILE_FACT");
    fs.mkdirSync(path.join(root, "job-search", "cv"), { recursive: true });
    fs.writeFileSync(path.join(root, "job-search", "cv", "acme_cv.pdf"), "TOP_SECRET_CV_CONTENT");

    const plan = planSync(root, { minScore: 60 });
    const serialized = JSON.stringify(plan);
    assert.equal(serialized.includes("TOP_SECRET_PROFILE_FACT"), false);
    assert.equal(serialized.includes("TOP_SECRET_CV_CONTENT"), false);
    assert.equal(serialized.includes("Jane Secret"), false);
    assert.equal(serialized.includes("private salary note"), false);
    assert.equal(serialized.includes("secret notes"), false);

    // Low-scoring ranked job excluded at default minScore 60.
    assert.equal(plan.items.some((i) => i.key === "low_role"), false);

    const acme = plan.items.find((i) => i.key === "acme_swe");
    assert.equal(acme.status, "interview");
    assert.equal(acme.deadline, "2026-12-30"); // tracker wins, NOT min(12-15, 12-30)!
    assert.equal(acme.applied_on, "2026-12-11");
    assert.equal(acme.cv_file, "acme_cv.pdf");
    assert.equal(acme.cover_letter_file, "acme_cl.pdf");

    const space = plan.items.find((i) => i.key === "spaceco_sre_intern");
    assert.equal(space.status, "no_response");
    assert.equal(space.url, null); // non-http source "referral" excluded from URL fallback

    const decline = plan.items.find((i) => i.key === "declineco_ml_intern");
    assert.equal(decline.status, "offer_declined");

    const draft = plan.items.find((i) => i.key === "draftco_fe_intern");
    assert.equal(draft.applied_on, null);
    assert.equal(draft.cv_file, "draft_cv.pdf");
    assert.equal(draft.cover_letter_file, "draft_cl.pdf");

    const revive = plan.items.find((i) => i.key === "exp_tracked");
    assert.equal(revive.status, "applied");
    assert.equal(revive.expired_only, false);

    // --all includes low-scoring ranked entry.
    const allPlan = planSync(root, { all: true });
    assert.equal(allPlan.items.some((i) => i.key === "low_role"), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("idempotent upsert plan: create, update_props, rekey_by_url, claimed key, ambiguous URL, expired-only, rebuild", () => {
  const root = makeWorkspace(
    {
      seen: {
        new_job: { company: "NewCo", title: "SWE", url: "https://new.test/1", status: "ranked", rank_score: 75 },
        upd_job: { company: "UpdCo", title: "SWE", url: "https://upd.test/1", status: "ranked", rank_score: 70 },
        rekey_job: { company: "RekeyCo", title: "SWE", url: "https://rekey.test/1", status: "ranked", rank_score: 80 },
        claimed_job: { company: "ClaimCo", title: "SWE", url: "https://shared.test/1", status: "ranked", rank_score: 72 },
        owner_job: { company: "OwnerCo", title: "SWE", url: "https://shared.test/2", status: "ranked", rank_score: 73 },
        ambig_job: { company: "AmbigCo", title: "SWE", url: "https://ambig.test/1", status: "ranked", rank_score: 74 },
        exp_present: { company: "Exp1", title: "SWE", url: "https://exp1.test/1", status: "expired" },
        exp_missing: { company: "Exp2", title: "SWE", url: "https://exp2.test/1", status: "expired" },
        exp_rekey: { company: "Exp3", title: "SWE", url: "https://exp3.test/1", status: "expired" },
      },
    },
    []
  );
  try {
    const remote = [
      // Keyless manual row sharing new_job URL must stay invisible!
      { page_id: "manual-1", key: "", url: "https://new.test/1", status: "ranked" },
      { page_id: "p-upd", key: "upd_job", url: "https://upd.test/1", status: "ranked" },
      { page_id: "p-rekey", key: "old_rekey_key", url: "https://rekey.test/1", status: "ranked" },
      // Claimed by owner_job in this same sync set.
      { page_id: "p-owner", key: "owner_job", url: "https://shared.test/1", status: "ranked" },
      // Two keyed rows share ambig.test/1.
      { page_id: "p-amb-1", key: "old_a", url: "https://ambig.test/1", status: "ranked" },
      { page_id: "p-amb-2", key: "old_b", url: "https://ambig.test/1", status: "ranked" },
      { page_id: "p-exp1", key: "exp_present", url: "https://exp1.test/1", status: "ranked" },
      { page_id: "p-exp3", key: "old_exp3", url: "https://exp3.test/1", status: "ranked" },
    ];

    const plan = planSync(root, { remote, rebuild: false });
    assert.deepEqual(plan.summary, {
      total: 9,
      create: 1,
      update_props: 2, // upd_job + owner_job
      rekey_by_url: 2, // rekey_job + exp_rekey (counted separately from update_props)
      update_expired_only: 1, // exp_present
      skip_expired_missing: 1, // exp_missing
      skip_ambiguous_url: 2, // claimed_job + ambig_job
    });

    const byKey = new Map(plan.actions.map((a) => [a.key, a]));
    assert.equal(byKey.get("new_job").action, "create");
    assert.equal(byKey.get("new_job").write_body, true);

    assert.equal(byKey.get("upd_job").action, "update_props");
    assert.equal(byKey.get("upd_job").write_body, false);

    assert.equal(byKey.get("rekey_job").action, "rekey_by_url");
    assert.equal(byKey.get("rekey_job").old_key, "old_rekey_key");
    assert.equal(byKey.get("rekey_job").write_body, false);

    assert.equal(byKey.get("claimed_job").action, "skip_ambiguous_url");
    assert.equal(byKey.get("claimed_job").reason, "key_claimed_by_other_item");

    assert.equal(byKey.get("ambig_job").action, "skip_ambiguous_url");
    assert.deepEqual(byKey.get("ambig_job").matching_keys, ["old_a", "old_b"]);

    assert.equal(byKey.get("exp_present").action, "update_expired_only");
    assert.deepEqual(byKey.get("exp_present").updates, { status: "expired" });
    assert.equal(byKey.get("exp_present").write_body, false);

    assert.equal(byKey.get("exp_missing").action, "skip_expired_missing");

    assert.equal(byKey.get("exp_rekey").action, "rekey_by_url");
    assert.deepEqual(byKey.get("exp_rekey").updates, { key: "exp_rekey", status: "expired" });
    assert.equal(byKey.get("exp_rekey").write_body, false);

    // --rebuild allows rewriting body on non-expired updates, NEVER on expired-only entries.
    const rebuildPlan = planSync(root, { remote, rebuild: true });
    const rebuildByKey = new Map(rebuildPlan.actions.map((a) => [a.key, a]));
    assert.equal(rebuildByKey.get("upd_job").write_body, true);
    assert.equal(rebuildByKey.get("exp_present").write_body, false);
    assert.equal(rebuildByKey.get("exp_rekey").write_body, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("markSynced and CLI plan/mark-synced/status round-trip", () => {
  const root = makeWorkspace(
    {
      seen: {
        acme_swe: { company: "Acme", title: "SWE", url: "https://acme.test/1", status: "ranked", rank_score: 90 },
      },
    },
    []
  );
  const remoteFile = path.join(root, "remote.json");
  try {
    fs.writeFileSync(remoteFile, JSON.stringify([]));
    const before = getStatus(root);
    assert.equal(before.state_exists, false);

    const planOut = JSON.parse(
      execFileSync(
        process.execPath,
        [CLI_PATH, "plan", "--root", root, "--min-score", "60", "--remote", remoteFile],
        { encoding: "utf8" }
      )
    );
    assert.equal(planOut.summary.create, 1);

    const marked = JSON.parse(
      execFileSync(
        process.execPath,
        [
          CLI_PATH,
          "mark-synced",
          "--root",
          root,
          "--destination",
          "notion",
          "--target-id",
          "db-42",
          "--today",
          "2026-12-29",
        ],
        { encoding: "utf8" }
      )
    );
    assert.deepEqual(marked, {
      destination: "notion",
      last_sync: "2026-12-29",
      target_id: "db-42",
    });

    const saved = readJsonFile(path.join(root, "job-search", "pipeline-sync-state.json"));
    assert.deepEqual(saved, marked);
    assert.equal(markSynced(root, { last_sync: "2026-12-30" }).destination, "notion");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
