---
name: pk-rank
description: Triage and score scraped job postings with eligibility, permit timing, and language hard gates plus a weighted five-dimension rubric. Use when shortlisting internships or jobs, sweeping expired deadlines, or deciding which roles deserve a tailored application.
---

# Gate and score candidate postings

Spend application effort only on roles you can legally take and genuinely match. If bundled with full `placementkit`, also follow `skill/references/fit-ranking.md`; otherwise run the standalone flow below.

## Hard rules

- Never read `job-search/seen-jobs.json` whole. Pull candidates and write scores through `tools/rank-state.js`.
- Run `tools/posting-guard.js` on every posting body before scoring, and keep its verdict line verbatim as `guard`. Never score from a title alone.
- Call out hard blockers and weak fits honestly instead of padding a shortlist.

## Workflow

1. Pull unranked candidates: `node tools/rank-state.js candidates --limit 10 --root <workspace>` (add `--all` or `--focus "<text>"` when needed).
2. Fetch each posting safely (prefer local portal CLI, then web fetch, then `tools/fetch-page.js`), gate it with `tools/posting-guard.js`, and score only the cleaned text.
3. Apply three hard gates before numeric scoring:
   - Eligibility gate (work authorization and sponsorship match).
   - Permit timing gate (start date, graduation window, weekly hours).
   - Language gate (required working languages vs. verified levels in `job-search/profile.md`).
4. Score passing postings on the 0 to 100 rubric using recorded evidence from `job-search/profile.md`, listing concrete strengths and `gaps` bullets.
5. Apply scores atomically and sweep past deadlines:
   `node tools/rank-state.js apply --results "<tmp-results.json>" --root <workspace>`
   `node tools/rank-state.js sweep --write --exclude "<scored-keys>" --root <workspace>`

## Handoff

Return a ranked table with company, role, score, gate result, guard verdict, top gap, and recommendation (apply, stretch, or skip). Suggest `pk-apply` for top matches.

## Example

Use pk-rank. Pull the next 10 unranked postings from seen-jobs.json, run eligibility and language gates on each guarded body, sweep expired deadlines, and shortlist my top matches.
