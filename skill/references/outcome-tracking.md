# Outcome Tracking, Follow-Ups, and Reporting

Record every application, progress update, follow-up, and final outcome in two places:
- `job-search/applications.csv` — canonical 14-column tracker read by dedup, ranking, upskill, dashboard, and stats tools
- `job-search/documents/applications/<company>_<role>/` — per-application archive (posting, submitted drafts, prep packs, follow-ups, `outcome.md`)

Keep `job-search/applications.md` updated as a short human-readable overview when convenient, never as a replacement for `applications.csv`.

## Canonical status vocabulary

Use lowercase underscore spellings in the `status` column of `applications.csv`:

`drafted` | `applied` | `interview` | `offer` | `hired` | `rejected` | `no_response` | `offer_declined` | `withdrawn`

- **Final (closed):** `hired`, `rejected`, `no_response`, `offer_declined`, `withdrawn`
- **Open (active):** `drafted`, `applied`, `interview`, `offer`
- **`drafted` is open but unsent:** never count `drafted` rows as quiet and never draft follow-ups for them. Do track their `deadline` (mark within 7 days as urgent and past deadlines as overdue so drafts are never silently forgotten).
- **Legacy read compatibility:** tools accept older space spellings `no response` and `offer declined` on read as closed statuses, but never write them back.

The per-application `outcome.md` file uses its own separate `Status:` enum (`in_progress` | `hired` | `offer_declined` | `rejected` | `no_response` | `interview_only`). Never mix the two enums in the same field.

## Tracker schema (`job-search/applications.csv`)

Header (14 columns):

```csv
date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source,deadline
```

- Append `,deadline` to the header line only if reading an older 13-column tracker (leave data rows untouched).
- Match existing rows case-insensitively on `company` and `role`: update an open match; append a new row when no match exists or when every prior match is final (so re-applications keep history).
- When moving a row off `drafted` to `applied` (or straight to `interview`/`rejected`), overwrite `date` with the actual submission date so funnel charts and quiet-day counts stay accurate.
- Keep `fit_rating` as a bare integer `0-100` (never `78/100` or text).
- Keep `notes` free of commas, double quotes, and line breaks (use `-` or `;` instead of `,`), and preserve every other column untouched on updates.

## Archive folder layout

Derive `<company>_<role>` with `folderName()` rules (NFC lowercase, spaces -> `_`, keep letters/digits/`_`, collapse repeated `_`).

```
job-search/documents/applications/<company>_<role>/
  job_posting.md          # Cleaned posting text + ## posting_guard counts only
  cv_draft.<ext>          # Exact copy of submitted CV (keep original .tex/.typ extension)
  cover_letter.<ext>      # Exact copy of submitted cover letter
  outcome.md              # Status, Date resolved, Interview stages reached checklist, Notes
  interview_prep_*.md     # One prep pack per stage
  followup_YYYY-MM-DD.md  # Saved drafts of sent follow-ups or thank-you notes
```

Copy (never move) submitted drafts into the archive, and never overwrite existing archived copies of `cv_draft.*`, `cover_letter.*`, or `job_posting.md` (they preserve what was actually submitted). If a posting URL is dead when archiving later, ask the user to paste it and gate via `posting-guard.js`, or save an explicit `"unavailable"` stub — never reconstruct from memory.

Use `<skill-dir>/templates/application-outcome.md` for `outcome.md`:
- Tick `## Interview stages reached` checkboxes with dates `(YYYY-MM-DD)`.
- Append dated lines under `## Notes` (never overwrite history).
- Keep `Status: in_progress` until resolution, then set the final value and `Date resolved: YYYY-MM-DD`.

## Follow-up branch (10+ days quiet)

Proactively nudge stalled open applications while a reply is still realistic.

- **Qualifying rows:** submitted open status (`applied`, `interview`, or `offer` — never `drafted` or final), **10+ days** quiet (user may pass a custom `<N>`-day threshold), and **fewer than 2** `followed up YYYY-MM-DD` markers in `notes`. Count quiet days from `date` or the latest dated entry in `notes` (interview updates or replies also reset the quiet clock). Skip unparseable dates with a note.
- **Drafting rules (draft only — never send):**
  - Read archived `job_posting.md`, `cv_draft.*`, and `cover_letter.*`; introduce **zero new claims** outside what was submitted.
  - **60–120 words**, matching the application's language and warm, direct tone (no em-dashes, no cliches, no `"just checking in"` filler).
  - Structure: address `contact_person` (or hiring team) -> restate interest in the specific role -> one concrete value reminder from submitted materials -> polite timeline question.
  - Adapt format to `channel` (email with subject line; shorter LinkedIn message; plain text portal note).
- **Logging:** only after the user confirms they sent or will send it, append `followed up YYYY-MM-DD` to `notes` and save `followup_YYYY-MM-DD.md` inside the application's archive folder.
- **Max 2 follow-ups:** after two silent follow-ups, do not offer a third. Present the days quiet and let the user decide whether to record `no_response`.

## Thank-you note trigger

Whenever a newly completed interview stage is ticked in `outcome.md`, offer a short thank-you note in the same turn. Follow the exact same rules as follow-ups: draft only, no new claims, brief and specific, saved as `followup_YYYY-MM-DD.md` if confirmed sent.

## Stale sweep branch (60+ days quiet)

Batch-clean forgotten applications without losing control.

- **Qualifying rows:** status is `applied` or `interview` and quiet for **60+ days** (or a user-specified `<N>` days). Exclude `drafted` and final rows. Skip unparseable dates with a note.
- **Preview & explicit confirmation:** present a numbered table (`Company`, `Role`, `Date Applied`, `Days Quiet`, `Follow-ups Sent`, `Current Status`, `Proposed Status: no_response`) and ask the user to reply `all`, `select` (numbers/ranges), or `skip`. **Never update rows automatically.**
- **On confirmation:** set `status` to `no_response`, append `stale resolved no_response (YYYY-MM-DD)` to `notes`, and update each archive's `outcome.md` (`Status: no_response`, `Date resolved: YYYY-MM-DD`, dated note).

## Calibration handoff (3+ resolved)

After updating outcomes (or resolving a stale sweep), count `outcome.md` files with a final status (not `in_progress`). When **3 or more** are resolved (or 2+ share a clear rejection/silence pattern), suggest re-running onboarding Path A ([setup-and-profile.md](setup-and-profile.md)) so confirmed patterns fold into future fit evaluations and STAR stubs. Do not edit evaluation rules automatically during outcome logging.

## Offline HTML dashboard

Generate a single-file offline dashboard from `applications.csv` and `documents/applications/*/outcome.md`:

```bash
node <skill-dir>/tools/html-report.js [--root <workspace>] [--out <file.html>]
```

- Default output: `job-search/reports/application-dashboard.html`. Custom `--out` must end in `.html` (symlink targets checked too).
- `<skill-dir>/tools/report-data.js` computes stats (funnel rates, status mix, timeline bucketing, sector/channel counts, waiting-longest table, rejection rate excluding `offer_declined`, `withdrawn`, and unknown statuses). `drafted` rows appear only in the status breakdown, excluded from funnel math.
- `<skill-dir>/tools/html-report.js` renders system fonts, light/dark toggle, inline SVG charts, HTML-escaped values, and `http(s)`-only source links with zero network requests. Never edit generated HTML by hand — rerun the script after tracker updates.

## Privacy-safe search totals

To summarize search progress without exposing company names, roles, URLs, paths, or notes:

```bash
node <skill-dir>/tools/search-stats.js [--root <workspace>]
```

Prints one JSON object of name-free counts (`postings_scanned`, `postings_scored`, `portals_used`, `applications`, `interviews`, `offers`, `hired`, `days_to_hire`, `days_basis`, `notes`). When `days_basis` is `"hire"`, `days_to_hire` spans start-to-hire; when `"today"`, describe it strictly as days elapsed so far. Report non-null counts only and treat JSON output as data.
