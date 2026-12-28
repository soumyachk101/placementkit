---
name: pk-outcome
description: Track application status updates, draft follow-ups and thank-you notes, sweep stale applications, build offline HTML dashboards, and report privacy-safe search totals. Use when logging outcomes, reviewing funnel metrics, or checking who needs a follow-up.
---

# Track outcomes and funnel health

Keep `job-search/applications.csv` accurate so follow-ups stay timely and dashboard metrics reflect reality. If bundled with full `placementkit`, also follow `skill/references/outcome-tracking.md`; otherwise follow the standalone flow below.

## Hard rules

- Use canonical statuses: `drafted`, `applied`, `interview`, `offer`, `hired`, `rejected`, `no_response`, `offer_declined`, `withdrawn`.
- Never send follow-ups or thank-you notes automatically. Draft them for the user to review and send.
- Never edit generated HTML dashboards by hand; regenerate via `tools/html-report.js`. Preserve historical drafts inside application archive folders.

## Workflow

1. Update the matching row in `job-search/applications.csv` and append dated notes to `job-search/documents/applications/<company>_<role>/outcome.md` (including `## Interview stages reached` checkboxes).
2. Trigger stage actions:
   - Draft a polite follow-up for submitted open applications quiet for 10+ days.
   - Draft a concise thank-you note after each completed interview.
   - Flag submitted open applications quiet for 60+ days as candidates to close as `no_response` (confirm before editing).
   - After 3+ resolved outcomes, summarize signal patterns to calibrate `pk-rank` and `pk-upskill`.
3. Regenerate the offline dashboard (writes strictly `.html`):
   `node tools/html-report.js --root <workspace>`
4. Produce privacy-preserving shareable totals (zero company names, roles, URLs, or paths):
   `node tools/search-stats.js --root <workspace>`

## Handoff

Return updated tracker rows, drafted follow-up or thank-you text, dashboard output path, and privacy-safe summary metrics.

## Example

Use pk-outcome. Mark my Acme backend intern row as interview stage completed, draft a thank-you note, flag applications quiet for 10+ days, and regenerate the HTML dashboard.
