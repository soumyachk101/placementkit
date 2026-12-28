---
name: pk-upskill
description: Analyze skill gaps across ranked and tracked roles or against a single guarded job posting, then produce a prioritized heatmap and dependency-ordered study plan. Use when deciding what to learn next, closing recurring gaps, or saving a timestamped upskill report.
---

# Turn recurring gaps into a study plan

Prioritize learning by actual gap evidence from postings rather than guesswork. If bundled with full `placementkit`, also follow `skill/references/upskill-plan.md`; otherwise follow the standalone flow below.

## Hard rules

- In targeted mode, gate the job posting with `tools/posting-guard.js` before analyzing it; never analyze a title alone.
- In aggregate mode, never treat a blank or non-numeric `fit_rating` as `0` (skip it and report the skipped count instead).
- Separate recorded `gaps` bullets from inferred skills so provenance stays explicit.

## Workflow

1. Choose the mode:
   - Aggregate mode: collect recorded gaps and scores across ranked/tracked jobs (weighting each scored job by `(100 - score) / 100`).
   - Targeted mode: guard one target posting with `node tools/posting-guard.js --in <tmp> --html|--text --json`, then extract required vs. preferred skills against `job-search/profile.md`.
2. Run a two-pass gap analysis: Pass 1 diffs hard skills with weight and provenance (`recorded gap` vs. `inferred`); Pass 2 synthesizes recurring domain, tooling, and portfolio-proof gaps beyond raw keywords.
3. Render a prioritized heatmap ranking high-impact, closeable gaps first.
4. Build a dependency-ordered weekly study plan anchored in concrete build artifacts (small projects, tests, or write-ups) rather than passive reading.
5. Save a timestamped report under `job-search/upskill/` and note what changed since the previous report.

## Handoff

Return the mode, skipped-row count (if aggregate), top gap heatmap, ordered study milestones, and saved report path.

## Example

Use pk-upskill. Run an aggregate skill-gap analysis across my ranked backend internships, skip unrated rows cleanly, and save a 4-week study plan under job-search/upskill/.
