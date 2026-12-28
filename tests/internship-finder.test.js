"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  evaluateInternship,
  parseInternshipFields,
  parseProfilePreferences,
} = require("../tools/internship-guard");
const {
  discoverInternships,
  filterInternships,
  normalizeBoardResponse,
  parseWatchlist,
  validateSlug,
} = require("../tools/ats-search");

const GUARD_CLI = path.resolve(__dirname, "..", "tools", "internship-guard.js");
const ATS_CLI = path.resolve(__dirname, "..", "tools", "ats-search.js");

function makeWorkspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pk-intern-"));
  const jobSearch = path.join(root, "job-search");
  fs.mkdirSync(jobSearch, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, jobSearch };
}

test("parseInternshipFields extracts stipend, mode, duration, batch, and PPO", () => {
  const fields = parseInternshipFields({
    title: "Backend Engineering Intern",
    location: "Remote - India",
    description:
      "Paid 6-month full-time internship starting May 2026. Stipend: INR 35,000 - 45,000 per month. " +
      "Open to Class of 2026/2027 graduates. Strong PPO / return offer potential.",
  });
  assert.equal(fields.is_internship, true);
  assert.equal(fields.paid, true);
  assert.equal(fields.currency, "INR");
  assert.equal(fields.stipend_min, 35000);
  assert.equal(fields.stipend_max, 45000);
  assert.equal(fields.stipend_monthly_min, 35000);
  assert.equal(fields.stipend_monthly_max, 45000);
  assert.equal(fields.work_mode, "remote");
  assert.equal(fields.duration_months, 6);
  assert.equal(fields.hours_per_week, 40);
  assert.equal(fields.start_window, "May 2026");
  assert.deepEqual(fields.eligible_batches, [2026, 2027]);
  assert.equal(fields.ppo, true);
});

test("evaluateInternship detects high- and medium-severity student red flags", () => {
  const scam = evaluateInternship({
    title: "Web Dev Intern",
    description:
      "Unpaid internship for certificate only. Security deposit of Rs 2000 and registration fee required. " +
      "DM on WhatsApp to apply. Contact hr.team@gmail.com.",
  });
  assert.equal(scam.verdict, "reject");
  const codes = new Set(scam.red_flags.map((f) => f.code));
  assert.ok(codes.has("registration_fee"));
  assert.ok(codes.has("security_deposit"));
  assert.ok(codes.has("certificate_only"));
  assert.ok(codes.has("messaging_only_apply"));
  assert.ok(codes.has("free_email_recruiter"));

  const commission = evaluateInternship({
    title: "Growth Intern",
    description: "Remote commission-only role, no fixed stipend. 40 hrs/week.",
  });
  assert.equal(commission.verdict, "caution");
  assert.ok(commission.red_flags.some((f) => f.code === "commission_only"));

  const unpaidFt = evaluateInternship({
    title: "Frontend Intern",
    description: "Unpaid full-time internship for 3 months starting June 2026.",
  });
  assert.equal(unpaidFt.verdict, "caution");
  assert.ok(unpaidFt.red_flags.some((f) => f.code === "unpaid_full_time"));

  const mass = evaluateInternship(
    { title: "Campus Intern", description: "Paid INR 15,000/month internship." },
    {},
    { duplicate_city_count: 6 }
  );
  assert.equal(mass.verdict, "caution");
  assert.ok(mass.red_flags.some((f) => f.code === "mass_posting"));
});

test("parseProfilePreferences and conflict checks catch batch, stipend, exam, and duration mismatches", () => {
  const prefs = parseProfilePreferences(`
# Profile
## Internship preferences (optional)
- Graduation year / batch: 2027
- Exam windows: 2026-05-01..2026-05-20, Nov 2026
- Preferred duration: 2-4 months
- Currency: INR
- Minimum monthly stipend: 25,000
- PPO preference: required
`);
  assert.equal(prefs.graduationYear, 2027);
  assert.equal(prefs.minMonths, 2);
  assert.equal(prefs.maxMonths, 4);
  assert.equal(prefs.currency, "INR");
  assert.equal(prefs.minStipend, 25000);
  assert.equal(prefs.ppoPreference, "required");

  const report = evaluateInternship(
    {
      title: "ML Intern",
      description:
        "6-month internship starting May 2026. Stipend: INR 15,000/month. Class of 2026 graduates only. No PPO.",
    },
    prefs
  );
  assert.equal(report.verdict, "caution");
  const codes = new Set(report.conflicts.map((c) => c.code));
  assert.ok(codes.has("batch_mismatch"));
  assert.ok(codes.has("below_min_stipend"));
  assert.ok(codes.has("exam_window_overlap"));
  assert.ok(codes.has("duration_mismatch"));
  assert.ok(codes.has("ppo_missing"));
});

test("validateSlug and normalizeBoardResponse handle all 5 public ATS/feed formats safely", () => {
  assert.equal(validateSlug("acme-labs_1"), "acme-labs_1");
  assert.throws(() => validateSlug("../admin"));
  assert.throws(() => validateSlug("foo/bar"));
  assert.throws(() => validateSlug("http://127.0.0.1"));

  const gh = normalizeBoardResponse(
    "greenhouse",
    {
      jobs: [
        {
          title: "SWE Intern",
          absolute_url: "https://boards.greenhouse.io/acme/jobs/123",
          location: { name: "Remote" },
          updated_at: "2026-12-20T00:00:00Z",
          content: "<p>Paid $30/hr summer 2027 internship.</p>",
        },
      ],
    },
    { company: "Acme" }
  );
  assert.equal(gh.length, 1);
  assert.equal(gh[0].company, "Acme");
  assert.equal(gh[0].portal, "greenhouse");

  const lever = normalizeBoardResponse(
    "lever",
    [
      {
        text: "Data Intern",
        hostedUrl: "https://jobs.lever.co/beta/1",
        createdAt: Date.UTC(2026, 11, 21),
        categories: { location: "Hybrid - London", commitment: "Internship" },
        descriptionPlain: "Paid GBP 2000/month.",
      },
    ],
    { company: "Beta" }
  );
  assert.equal(lever.length, 1);
  assert.equal(lever[0].posted_at, "2026-12-21");

  const ashby = normalizeBoardResponse(
    "ashby",
    {
      jobs: [
        {
          title: "Backend Intern",
          jobUrl: "https://jobs.ashbyhq.com/gamma/1",
          location: "Bengaluru",
          isRemote: true,
          publishedAt: "2026-12-22",
          employmentType: "Intern",
          descriptionPlain: "Paid INR 40k/month.",
        },
      ],
    },
    { company: "Gamma" }
  );
  assert.equal(ashby.length, 1);
  assert.equal(ashby[0].work_mode, "remote");

  const remotive = normalizeBoardResponse("remotive", {
    jobs: [
      {
        title: "Frontend Intern",
        company_name: "RemoteCo",
        url: "https://remotive.com/remote-jobs/1",
        candidate_required_location: "Worldwide",
        publication_date: "2026-12-23T09:00:00",
        salary: "$1,500/month",
        description: "<p>3-month internship</p>",
      },
    ],
  });
  assert.equal(remotive.length, 1);
  assert.match(remotive[0].description, /1,500\/month/);

  const arbeitnow = normalizeBoardResponse("arbeitnow", {
    data: [
      {
        title: "Working Student Developer",
        company_name: "BerlinTech",
        url: "https://www.arbeitnow.com/jobs/1",
        location: "Berlin",
        remote: true,
        created_at: Math.floor(Date.UTC(2026, 11, 24) / 1000),
        job_types: ["part-time"],
        description: "<p>EUR 1500 per month</p>",
      },
    ],
  });
  assert.equal(arbeitnow.length, 1);
  assert.equal(arbeitnow[0].posted_at, "2026-12-24");

  assert.throws(() => parseWatchlist({ boards: [{ provider: "evil", slug: "x", enabled: true }] }));
});

test("discoverInternships filters, skips scams when storing, deduplicates, and writes safe digest", async (t) => {
  const { root, jobSearch } = makeWorkspace(t);
  fs.writeFileSync(
    path.join(jobSearch, "watchlist.json"),
    JSON.stringify({
      version: 1,
      defaults: { internOnly: true, maxAgeDays: 30 },
      boards: [
        { provider: "greenhouse", slug: "acme", company: "Acme", enabled: true },
        { provider: "lever", slug: "skip-me", company: "SkipMe", enabled: false },
      ],
      feeds: [{ provider: "remotive", enabled: true, query: "intern" }],
    })
  );

  const mockFetcher = async (url) => {
    if (url.includes("boards-api.greenhouse.io/v1/boards/acme")) {
      return {
        jobs: [
          {
            title: "Senior Staff Architect",
            absolute_url: "https://boards.greenhouse.io/acme/jobs/1",
            location: { name: "Remote" },
            updated_at: "2026-12-26",
            content: "Full-time senior role.",
          },
          {
            title: "Backend Engineering Intern",
            absolute_url: "https://boards.greenhouse.io/acme/jobs/2",
            location: { name: "Remote" },
            updated_at: "2026-12-26",
            content: "Paid INR 40,000/month 3-month internship for 2027 batch with PPO.",
          },
          {
            title: "Campus Ambassador Intern",
            absolute_url: "https://boards.greenhouse.io/acme/jobs/3",
            location: { name: "Remote" },
            updated_at: "2026-12-26",
            content: "Registration fee of Rs 500 required. Apply on Telegram.",
          },
        ],
      };
    }
    if (url.includes("remotive.com/api/remote-jobs")) {
      return {
        jobs: [
          {
            title: "Cloud Intern",
            company_name: "SkyCo",
            url: "https://remotive.com/remote-jobs/99",
            publication_date: "2026-12-26",
            salary: "$2000/month",
            description: "Paid remote internship, 4 months, batch 2027.",
          },
        ],
      };
    }
    throw new Error(`unexpected URL: ${url}`);
  };

  const first = await discoverInternships({
    root,
    fetcher: mockFetcher,
    today: "2026-12-28",
    store: true,
    digest: true,
  });
  assert.equal(first.sources.length, 2);
  assert.equal(first.counts.fetched, 4);
  assert.equal(first.counts.matched, 3);
  assert.equal(first.counts.rejected, 1);
  assert.equal(first.stored.added.length, 2);
  assert.equal(fs.existsSync(first.digest_path), true);
  const digestText = fs.readFileSync(first.digest_path, "utf8");
  assert.match(digestText, /Backend Engineering Intern/);
  assert.match(digestText, /Cloud Intern/);
  assert.match(digestText, /registration_fee/);

  // Second run skips already-stored clean internships.
  const second = await discoverInternships({
    root,
    fetcher: mockFetcher,
    today: "2026-12-28",
    store: false,
  });
  assert.equal(second.counts.duplicates, 2);
  assert.equal(second.items.length, 1);
  assert.equal(second.items[0].guard.verdict, "reject");

  // Guard rejects escaping --digest path.
  await assert.rejects(
    () =>
      discoverInternships({
        root,
        fetcher: mockFetcher,
        today: "2026-12-28",
        digest: "../escape.md",
      }),
    /outside job-search/
  );

  // Filter helper checks min stipend & currency cleanly.
  const filtered = filterInternships(first.items, {
    minStipend: 30000,
    currency: "INR",
    batch: 2027,
    remoteOnly: true,
    paidOnly: true,
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].company, "Acme");
});

test("internship-guard and ats-search CLIs handle help, reject exit 1, and bad args exit 2", (t) => {
  const { root } = makeWorkspace(t);
  const tmpPosting = path.join(root, "scam.txt");
  fs.writeFileSync(tmpPosting, "Training fee of Rs 999 required to join this internship.");

  const guardRes = spawnSync(process.execPath, [GUARD_CLI, "--in", tmpPosting, "--json"], {
    encoding: "utf8",
  });
  assert.equal(guardRes.status, 1);
  const parsed = JSON.parse(guardRes.stdout);
  assert.equal(parsed.verdict, "reject");

  const atsHelp = spawnSync(process.execPath, [ATS_CLI, "--help"], { encoding: "utf8" });
  assert.equal(atsHelp.status, 0);
  assert.match(atsHelp.stdout, /--provider/);

  const atsEmpty = spawnSync(process.execPath, [ATS_CLI, "--root", root, "--json"], {
    encoding: "utf8",
  });
  assert.equal(atsEmpty.status, 0);
  assert.equal(JSON.parse(atsEmpty.stdout).sources.length, 0);

  const atsBad = spawnSync(process.execPath, [ATS_CLI, "--unknown-flag"], { encoding: "utf8" });
  assert.equal(atsBad.status, 2);
});
