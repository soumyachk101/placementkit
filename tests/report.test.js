/**
 * [INPUT]: depends on node:assert/strict, node:child_process, node:fs, node:os, node:path, node:test, ../tools/report-data, ../tools/html-report
 * [OUTPUT]: unit and CLI tests covering CSV loading, status buckets, outcome checklists, timelines, escaping, and symlink guards
 * [POS]: verification suite for tools/report-data.js and tools/html-report.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const reportData = require("../tools/report-data");
const htmlReport = require("../tools/html-report");

const HTML_BIN = path.join(__dirname, "..", "tools", "html-report.js");

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pk-report-"));
  fs.mkdirSync(path.join(root, "job-search", "documents", "applications"), { recursive: true });
  return root;
}

test("report-data handles BOM, legacy 13-col rows, outcome checklists, funnel, and true rejection rate", () => {
  const root = makeWorkspace();
  try {
    const csvHeader =
      "date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source";
    const csvRows = [
      "2026-01-05,Alpha Inc,Fintech,Backend Intern,internship,LinkedIn,applied,,8,waiting,,,https://example.com/1",
      "2026-01-10,Beta Corp,AI,ML Intern,internship,Direct,rejected,,7,nope,,,javascript:alert(1)",
      "2026-01-12,Gamma Ltd,Cloud,SRE Intern,internship,Referral,no response,,9,silent,,,",
      "2026-01-14,Delta AG,SaaS,Product Intern,internship,Portal,offer declined,,8,chose other,,,https://example.com/4",
      "2026-01-16,Epsilon BV,DevTools,CLI Intern,internship,GitHub,withdrawn,,6,exam clash,,,",
      "2026-01-18,Zeta Co,Bio,Data Intern,internship,LinkedIn,mystery_state,,5,weird,,,",
      "2026-01-20,Eta Labs,EdTech,Frontend Intern,internship,Wellfound,hired,,10,accepted,,,https://example.com/7",
      "2026-01-22,Theta AI,AI,Research Intern,internship,Direct,drafted,,8,todo,,,",
      ",,,,,,,,,,,,",
    ];
    fs.writeFileSync(
      path.join(root, "job-search", "applications.csv"),
      `\uFEFF${csvHeader}\n${csvRows.join("\n")}\n`,
      "utf8"
    );

    const betaDir = path.join(root, "job-search", "documents", "applications", "beta_corp_ml_intern");
    fs.mkdirSync(betaDir, { recursive: true });
    fs.writeFileSync(
      path.join(betaDir, "outcome.md"),
      [
        "# Outcome",
        "## Interview stages reached",
        "- [x] Technical interview",
        "- [ ] Final round",
        "## Notes",
        "- [x] Offer mentioned in gossip should not advance stage",
      ].join("\n"),
      "utf8"
    );

    const data = reportData.load(root, "2026-02-01");
    assert.equal(data.rows.length, 8);
    assert.equal(data.sent.length, 7);
    assert.equal(data.counts.Drafted, 1);
    assert.equal(data.counts.Active, 1);
    assert.equal(data.counts.Hired, 1);
    assert.equal(data.counts["Rejected/Closed"], 5);
    assert.deepEqual([...data.unknown], ["mystery_state"]);

    const beta = data.rows.find((r) => r.company === "Beta Corp");
    assert.equal(beta._stage, 2); // Technical interview (not Notes offer, not Recruiter screen)

    // Funnel: 7 applied; Beta (2) + Delta (5) + Eta (6) reached interview -> 3; Delta + Eta -> 2 offers; Eta -> 1 hired
    assert.deepEqual(data.funnel, [
      { label: "Applied", count: 7 },
      { label: "Interview", count: 3 },
      { label: "Offer", count: 2 },
      { label: "Hired", count: 1 },
    ]);
    assert.equal(data.progressRate, "43%");
    // Rejected = Beta (rejected) + Gamma (no response) = 2
    // Final = Beta + Gamma + Delta (offer declined) + Epsilon (withdrawn) + Eta (hired) = 5 (mystery_state excluded)
    assert.equal(data.rejected, 2);
    assert.equal(data.final, 5);
    assert.equal(data.rejectionRate, "40%");
    assert.equal(data.timeline.unit, "week");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("report-data rejects non-UTF-8 CSV and missing required columns", () => {
  const root = makeWorkspace();
  try {
    const csvPath = path.join(root, "job-search", "applications.csv");
    fs.writeFileSync(csvPath, Buffer.from([0x63, 0x6f, 0x6d, 0x70, 0x0a, 0xff, 0xfe]));
    assert.throws(() => reportData.load(root), /UTF-8/);

    fs.writeFileSync(csvPath, "company;role;status\nAcme;Dev;applied\n", "utf8");
    assert.throws(() => reportData.load(root), /company, role, and status/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("report-data timeline switches cleanly between week, month, and year buckets", () => {
  const wk = reportData.timeline(
    [{ date: "2026-12-01" }, { date: "2026-12-10" }],
    "2026-12-20"
  );
  assert.equal(wk.unit, "week");
  assert.equal(wk.buckets.reduce((s, b) => s + b.count, 0), 2);

  const mo = reportData.timeline(
    [{ date: "2026-01-01" }, { date: "2026-06-15" }],
    "2026-07-01"
  );
  assert.equal(mo.unit, "month");
  assert.equal(mo.buckets.length, 6);

  const yr = reportData.timeline(
    [{ date: "2024" }, { date: "2026-02-01" }],
    "2026-03-01"
  );
  assert.equal(yr.unit, "year");
  assert.equal(yr.buckets.length, 3);
});

test("html-report escapes HTML, restricts links to http(s), includes footer, and guards --out symlinks", () => {
  const root = makeWorkspace();
  try {
    fs.writeFileSync(
      path.join(root, "job-search", "applications.csv"),
      [
        "date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source,deadline",
        '2026-01-02,"<script>alert(1)</script>","AI & ML","Dev <b>Intern</b>",internship,Direct,applied,,9,"note ""x""",,,,javascript:alert(2),2026-02-01',
        "2026-01-04,Safe Co,Cloud,Backend Intern,internship,LinkedIn,interview,,8,ok,,,https://jobs.example.com/42,",
      ].join("\n"),
      "utf8"
    );

    const data = reportData.load(root, "2026-01-20");
    const html = htmlReport.render(data);
    assert.match(html, /Generated by placementkit/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.doesNotMatch(html, /href='javascript:/);
    assert.match(html, /href='https:\/\/jobs\.example\.com\/42'/);
    assert.match(html, /Deadline/);
    assert.match(html, /<svg class='chart'/);
    assert.match(html, /data-theme/);

    assert.equal(htmlReport.isSafeHtmlOutputPath(path.join(root, "out.txt")), false);
    const badTarget = path.join(root, "target.sh");
    const evilLink = path.join(root, "sneaky.html");
    fs.symlinkSync(badTarget, evilLink);
    assert.equal(htmlReport.isSafeHtmlOutputPath(evilLink), false);

    const badRun = spawnSync(process.execPath, [HTML_BIN, "--root", root, "--out", evilLink], {
      encoding: "utf8",
    });
    assert.equal(badRun.status, 2);

    const outPath = path.join(root, "job-search", "reports", "application-dashboard.html");
    const stdout = execFileSync(process.execPath, [HTML_BIN, "--root", root], { encoding: "utf8" });
    assert.match(stdout, /wrote /);
    assert.ok(fs.existsSync(outPath));
    assert.match(fs.readFileSync(outPath, "utf8"), /Generated by placementkit/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("html-report rejects chained dangling symlinks, cycles, and chains deeper than 20 hops", () => {
  const root = makeWorkspace();
  try {
    const dirA = path.join(root, "dirA");
    const dirB = path.join(root, "dirB");
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });

    // Chained dangling symlink: a.html -> b.html -> target.txt
    const targetTxt = path.join(root, "target.txt");
    const linkB = path.join(root, "b.html");
    const linkA = path.join(root, "a.html");
    fs.symlinkSync(targetTxt, linkB);
    fs.symlinkSync(linkB, linkA);
    assert.equal(htmlReport.isSafeHtmlOutputPath(linkA), false);

    const cliBlocked = spawnSync(process.execPath, [HTML_BIN, "--root", root, "--out", linkA], {
      encoding: "utf8",
    });
    assert.equal(cliBlocked.status, 2);
    assert.equal(fs.existsSync(targetTxt), false);

    // Relative cross-directory dangling chain: dirA/x.html -> ../dirB/y.html -> target.txt
    fs.symlinkSync("../target.txt", path.join(dirB, "y.html"));
    fs.symlinkSync("../dirB/y.html", path.join(dirA, "x.html"));
    assert.equal(htmlReport.isSafeHtmlOutputPath(path.join(dirA, "x.html")), false);

    // Cycle: loop1.html -> loop2.html -> loop1.html
    const loop1 = path.join(root, "loop1.html");
    const loop2 = path.join(root, "loop2.html");
    fs.symlinkSync(loop2, loop1);
    fs.symlinkSync(loop1, loop2);
    assert.equal(htmlReport.isSafeHtmlOutputPath(loop1), false);

    // Depth > 20 rejected
    const finalHtml = path.join(root, "final.html");
    fs.writeFileSync(finalHtml, "<html/>", "utf8");
    let prev = finalHtml;
    for (let i = 0; i <= 20; i++) {
      const next = path.join(root, `hop-${i}.html`);
      fs.symlinkSync(prev, next);
      prev = next;
    }
    assert.equal(htmlReport.isSafeHtmlOutputPath(prev), false);

    // Valid short chain ending at .html accepted
    const okB = path.join(root, "ok-b.html");
    const okA = path.join(root, "ok-a.html");
    fs.symlinkSync(finalHtml, okB);
    fs.symlinkSync(okB, okA);
    assert.equal(htmlReport.isSafeHtmlOutputPath(okA), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
