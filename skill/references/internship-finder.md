# Internship Finder

Discover student internships, co-ops, and apprenticeships from public, auth-free ATS job boards and feeds, screen every posting for student-facing scams or profile conflicts, deduplicate against `job-search/seen-jobs.json`, and export a markdown digest.

## Supported sources

| Provider | Type | Endpoint shape | Auth required |
|---|---|---|---|
| `greenhouse` | Company ATS board | `boards-api.greenhouse.io/v1/boards/<slug>/jobs?content=true` | No |
| `lever` | Company ATS board | `api.lever.co/v0/postings/<slug>?mode=json` | No |
| `ashby` | Company ATS board | `api.ashbyhq.com/posting-api/job-board/<slug>?includeCompensation=true` | No |
| `remotive` | Public remote feed | `remotive.com/api/remote-jobs` | No |
| `arbeitnow` | Public job feed | `www.arbeitnow.com/api/job-board-api` | No |

All slugs are strictly validated before interpolation, and live fetches run `tools/robots-check.js` SSRF/public-host checks with `redirect: "error"`, a 15s timeout, and a 5 MB response cap.

## Configure `job-search/watchlist.json`

`placementkit install` and `placementkit add` scaffold `job-search/watchlist.json` with all entries disabled by default so nothing queries third-party boards until you opt in. Set `"enabled": true` on the company boards or feeds you care about:

```json
{
  "version": 1,
  "defaults": {
    "internOnly": true,
    "remoteOnly": false,
    "paidOnly": false,
    "maxAgeDays": 45
  },
  "boards": [
    { "provider": "greenhouse", "slug": "acme-labs", "company": "Acme Labs", "enabled": true }
  ],
  "feeds": [
    { "provider": "remotive", "enabled": false, "query": "intern" }
  ]
}
```

## Profile preferences

Fill the optional **Internship preferences** section in `job-search/profile.md` so conflict checks match your schedule and eligibility:

- `Graduation year / batch:` (e.g. `2027`)
- `Exam windows:` (e.g. `2026-05-01..2026-05-20, Nov 2026`)
- `Preferred duration:` (e.g. `2-6 months`)
- `Currency:` (e.g. `INR` or `USD`)
- `Minimum monthly stipend:` (e.g. `25000`)
- `PPO preference:` (`required`, `preferred`, or `any`)

## Workflow

1. **Discover and filter from watchlist or single board:**

   ```bash
   node <skill-dir>/tools/ats-search.js --root <workspace> --paid --remote --since 14 --digest --store
   node <skill-dir>/tools/ats-search.js --provider greenhouse --slug acme-labs --company "Acme Labs" --batch 2027 --json
   ```

   Or run via the main CLI: `npx placementkit internships --remote --paid --digest`.

2. **Review safety verdicts (`internship-guard.js`):**

   - **`reject`** (high severity): registration/training/onboarding fees, security/kit deposits, certificate-only pay, or Telegram/WhatsApp-only apply links. Skipped by `--store` unless `--include-rejected` is passed.
   - **`caution`** (medium severity or profile conflict): commission-only pay, unpaid full-time commitment, personal free-email recruiters, mass multi-city postings (5+ cities), batch mismatch, below minimum stipend, exam-window overlap, or duration mismatch.
   - **`ok`**: no red flags or blocking profile conflicts detected.

   Run standalone on any pasted posting or JSON file:

   ```bash
   node <skill-dir>/tools/internship-guard.js --in job-search/documents/postings/posting.txt --root <workspace> --json
   ```

3. **Prompt-injection gate before scoring or tailoring:**

   `ats-search.js` treats every ATS response as untrusted third-party data. Before full scoring (`pk-rank`) or CV tailoring (`pk-apply`), run `<skill-dir>/tools/posting-guard.js` on the selected posting URL or saved text.

4. **Digest output:**

   `--digest` writes `job-search/reports/internship-digest.md` atomically and refuses paths outside `job-search/` or symlink targets.
