# Tailoring CVs, Cover Letters, and Form Fields

Use a **drafter-reviewer** workflow for every application. Before drafting, fetch and gate the posting ([web-research-and-safety.md](web-research-and-safety.md)), verify the source host, run the eligibility/permit/language gates and rubric ([fit-ranking.md](fit-ranking.md)), check optional salary data ([salary-benchmarking.md](salary-benchmarking.md)), and confirm the user wants to proceed.

Prefer the employer's own careers page over aggregator copies when available (aggregators often drop requisition IDs, seniority levels, and full requirements). Never draft from a title alone or an ungated posting.

## Resolve the active template

Check whether a custom template override is active (via an `ACTIVE-TEMPLATE` managed block in your workspace notes or `job-search/templates/cv/<name>/TEMPLATE.md` / `job-search/templates/cover-letters/<name>/TEMPLATE.md`).
- **Stock CV default:** `<skill-dir>/templates/cv/main.tex` (`moderncv` banking style, compiled with `lualatex`, hard **2-page** limit; students targeting US/early-career roles may explicitly request a **1-page** override).
- **Stock cover letter default:** `<skill-dir>/templates/cover-letter/cover.tex` (standard standalone TeX packages, compiled with `pdflatex`/`lualatex`/`xelatex`, hard **1-page** limit, **250–300 words** of body text).
- **Custom template active:** obey its declared source extension (`.tex`, `.typ`, etc.), compile command, font path, style rules, and page limit. Never silently fall back to stock LaTeX when a non-LaTeX template is active.

File naming uses the `<company>_<role>` subfolder rule:
- `job-search/cv/main_<company>_<role><CV_EXT>`
- `job-search/cover-letters/cover_<company>_<role><COVER_EXT>`

## Drafter-reviewer flow

1. **Draft** both CV and cover letter.
   - **CV language:** follow the `CV language` setting in `job-search/profile.md` (default `English`). Translate **every** section heading and `"Available upon request."` line if the CV language is not English.
   - **Cover letter language:** always match the posting's language so it reads naturally (not translated word-for-word).
   - **Requirement coverage:** address every stated requirement — match it or acknowledge it honestly with a bridge to adjacent skills. Engage nice-to-haves by name only when truthfully adjacent. Include requisition ID, availability/start date, commute/remote fit, and relevant languages when the posting raises them.
2. **Review** (use a read-only subagent when supported, passing both drafts and the posting inline; otherwise run a dedicated fresh-eyes review pass in the main session):
   - **Company research:** check `job-search/company-research/<slug>.json` first (30-day TTL); if missing/stale, research official website, mission, products, team, news, and reviews starting only from the company name (never posting links). Return structured cache data so the main flow saves it.
   - **3-source factual grounding audit:** check every date, employer, title, degree, metric, and URL in both drafts against the union of three sources: (1) `job-search/profile.md`, (2) the master CV baseline, and (3) `job-search/documents/` primary records. Report contradictions between the three sources as a profile-consistency warning; flag draft mismatches as `grounding` edits.
   - **Critique categories:** always emit all five, even if empty: missed keywords/requirements, company/team angles, action-oriented reframing, tone/style + behavioral-register check, and echo-trap flag table.
   - Return concrete exact-match replacements (`old_string`/`new_string`) plus judgment calls.
3. **Revise:** save the company research cache, apply verified edits, independently re-verify every company-specific claim against an official or independent fetched page before keeping it (never trust reviewer notes or snippets blindly), reject any suggestion that invents facts, and re-run the echo-trap check on every newly added or rewritten sentence.

## Writing style rules

- **No em-dashes (`--` / `—`).** Use commas, periods, or cleaner sentence structure.
- **No cliches or filler.** Cut "passionate about", "great fit", "leverage my skills", "hit the ground running", "drive results", "synergies".
- **No apologetic hedging.** State concrete value: "I built X, reducing Y by Z" instead of "I think I could contribute".
- **First person, active voice, warm and direct.** Match the user's natural register from behavioral notes in `job-search/profile.md`.
- **Forward-looking cover letter (not a CV recap).** Open with role + concrete connection; explain why this specific company early using verified facts; frame body paragraphs and 3–5 specific bullets around problems you can solve for them; close briefly and confidently.
- **Specific headline.** Pair role/degree focus with a concrete posting keyword instead of "Application for X".
- **Interview backtrack test.** Before keeping any reframed bullet, ask: *could the user explain this live in an interview without saying "well, what I actually meant was..."?* Reordering and honest emphasis are fine; blurring coursework into industry work or claiming adjacent tools as daily expertise gets flagged for user approval before shipping.
- **Verify live facts.** If a project metric, graduation date, or GPA changed recently, confirm and write the correction back to `job-search/profile.md`.

## Echo-trap filter

Apply this filter to CVs, cover letters, and application-form answers so drafts sound like the candidate, not the posting echoed back.

| Trap | Rule | Example |
|---|---|---|
| **1. Echo words** | Sort posting vocabulary first: **hard keywords** (tools, methods, certs, domain nouns, exact job titles) -> reuse accurately. **Voice words** (informal, metaphorical, or culture coinages like "messy", "create leverage", "startup-like", "move fast") -> never reuse; apply the spoken-word test (*would the candidate say this unprompted?*) and rewrite in normal field register. | "messy operational problems" -> "ill-structured planning problems" |
| **2. Phrase lifts** | Any unquoted run of **5+ words** copied from the posting (excluding names, titles, tool lists, cert names, and generic stock phrases like "work closely with the team") is a lift. Rewrite from the candidate's facts while keeping hard keywords. | Rebuilding the candidate's actual outcome instead of pasting the posting's responsibility line |
| **3. Website echoes** | Same 5+ word rule for company About pages, mission slogans, and recruiting copy. Use concrete verified facts (products, cities, segments), never slogans. | "empowering global builders" -> name the actual product/team |

Short quoted references to the posting's structure (for example `Against your "what you bring" list:`) are allowed. Always present a flag table in the final output:

| # | Trap | Draft text | Posting / source text | Suggested rewrite |
|---|---|---|---|---|

Rewrite every clear hit; mark borderline industry terms as `"your call"` for the user.

## CV layout, dates, and relevance-weighted cutting

- **In-progress qualifications:** never write a bare closed range like `2025-2026` for an unfinished degree or certification. Add `In progress, expected Month Year.` and keep profile statement, education entry, and availability note consistent.
- **Check tenure vs. visible output:** long spans with a single bullet look thin. Surface real secondary work, label phases (onboarding -> ownership), or state why the cycle was long — never invent projects or shrink dates.
- **Evidence links:** link verifiable projects, PRs, hackathons, and papers directly with `\href`, printing literal URLs for contact links (`LinkedIn`, `GitHub`, email, phone) so ATS parsers see text rather than icon-only links.
- **LaTeX escaping:** escape `&` (`\&`), `%` (`\%` — unescaped `%` silently eats the rest of the line!), `$` (`\$`), `#` (`\#`), `_` (`\_`), `~` (`\textasciitilde{}`), `^` (`\textasciicircum{}`). Wrap bullets starting with a literal `[` as `\item {[text]}`. Do not put `\vspace` between `\item` entries inside `itemize`.
- **ASCII date ranges only:** write `2024-2026` or `Mar 2025 - Jul 2025` with a single ASCII hyphen `-`, never `--` (LaTeX ligatures `--` into en-dash U+2013, breaking ATS importers like Workday), and avoid bare single years without an end date when a real range exists.
- **Relevance-weighted cutting (when overflowing):** score candidate lines on (1) relevance to this posting, (2) uniqueness, and (3) narrative load (does the cover letter depend on it?). Cut the lowest-total line regardless of section rather than chopping the oldest role blindly. Order: redundancies -> profile fluff -> low-relevance bullets -> supporting items -> low-relevance publications -> structural trims. Do not shrink geometry or line spacing to force-fit. Use `\enlargethispage{2-3\baselineskip}` only for tiny near-miss overflows and `\needspace{5\baselineskip}` only before an individual orphaned `\cventry` (never before `\section`).

## Compile, inspect, and ATS-check (mandatory)

1. **Compile** using the active template's declared command (for stock LaTeX: `lualatex -interaction=nonstopmode` for `moderncv` CVs; `pdflatex`/`lualatex`/`xelatex` for the standalone cover letter). Stop on missing packages and report exact `tlmgr` / system install commands without using `sudo`.
2. **Verify page count, raw ASCII dates, and layout metrics:**
   ```bash
   node <skill-dir>/tools/verify-pdf.js job-search/cv/main_<company>_<role>.pdf --pages 2 --ascii-dates --dump-text job-search/cv/main_<company>_<role>.txt --root <workspace>
   node <skill-dir>/tools/verify-pdf.js job-search/cover-letters/cover_<company>_<role>.pdf --pages 1 --root <workspace>
   node <skill-dir>/tools/verify-layout.js job-search/cv/main_<company>_<role>.pdf
   node <skill-dir>/tools/verify-layout.js job-search/cover-letters/cover_<company>_<role>.pdf
   ```
   (Substitute `--pages 1` for a student 1-page CV preference or custom template limits; `--min-chars` and repeatable `--contains "<term>"` are also supported.)
   - If Poppler (`pdftotext`/`pdfinfo`) is missing, both tools exit `2` with an install/skip note — mark degraded mode in the final summary and inspect visually.
   - `verify-pdf.js --ascii-dates` checks the **raw** PDF text layer for Unicode dashes next to 4-digit years (catching LaTeX `--` en-dashes while ignoring money/quantity ranges).
   - `verify-layout.js` catches holes >100pt, non-final pages ending >25% early, final pages >35% empty (>1 page), footer crowding (bottom 90pt), stranded headings, orphaned entry headers, and lone split list markers.
3. **Inspect rendered PDFs visually** (when the runtime can view PDFs/images) and inspect the dumped `.txt` file:
   - Readable UTF-8 text (no `(cid:NNN)` or Unicode replacement characters `U+FFFD`).
   - Literal email, phone, LinkedIn, and GitHub URLs present as text.
   - Correct single-column reading order and start/end years visible on every entry.
   - Keyword coverage table against the posting (`covered` / `synonym-only` / `missing (have it)` / `missing (gap)` — never stuff genuine gaps).
4. **Clean up:** delete the dumped `.txt` file and temporary LaTeX build files (`.aux`, `.log`, `.out`, `.fls`, `.fdb_latexmk`, `.synctex.gz`, and any `build/` directory from a custom template). Keep sources and PDFs.

## Archive and record

Before ending the turn:
- Present the final checklist, 3–5 tailoring decisions, echo-trap table, and created files.
- Upsert the `drafted` row in `job-search/applications.csv` (see [outcome-tracking.md](outcome-tracking.md) for columns and rules; also mirror in `applications.md` if used).
- Save the **cleaned** posting text verbatim into `job-search/documents/applications/<company>_<role>/job_posting.md` with a `## posting_guard` section recording **counts and verdict only** (never removed excerpts). Leave an existing archived `job_posting.md` untouched.

## Optional third artifact: application-form free-text fields

When a portal requests extra boxes (self-intro paragraph, structured project entries, character-limited pitch, motivation/competency answers), offer to draft them — only generate on confirmation.
- Same 3-source factual grounding and echo-trap check as CV/cover letter.
- **Self-introduction (100–200 words):** current status -> strongest quantified evidence -> trajectory -> link to this employer. Provide exact word count plus a trimmed variant noting which sentence to drop first.
- **Structured project entries:** descriptive project name (not employer name), actual role on that project, actual project dates (never invent narrowed dates), 100–150 word description (system/users -> hardest technical problem -> measurable result) + ~60-word short variant. Scope ownership strictly.
- **Hard character-limit pitches:** draft 4–6 concrete options (situations, not adjectives), **count characters programmatically** (never estimate), recommend one.
- Save as a single plain `.txt` file per employer alongside application drafts, with dates quick-reference and clearly marked `NOTE TO SELF` blocks (not for pasting).

## Custom template workflow

To register a user's own LaTeX, Typst, or other compile-to-PDF template:
1. Copy the manifest skeleton from `<skill-dir>/templates/custom-template.md` into `job-search/templates/cv/<name>/TEMPLATE.md` (or `cover-letters/<name>/TEMPLATE.md`), storing `template<ext>`, companion class/style/package files, and any bundled fonts — with all personal data replaced by `[PLACEHOLDER]` tokens.
2. Fill metadata: Type, Source extension, Engine/toolchain, Page limit, Fonts, Packages, Compile command (using `<file>` placeholder and redirecting TeX build files into `build/` with `rm -f <file>.pdf && mkdir -p build && ... && mv build/<file>.pdf ./` when supported), Style rules, Known pitfalls.
3. **Mandatory test compile:** copy to `_compile_test<ext>` with realistic dummy data, compile with the declared command, inspect the PDF and page count, record any pitfalls, then delete `_compile_test.*` and `build/`.
4. **Activate** with a single managed block (`<!-- BEGIN ACTIVE-TEMPLATE --> ... <!-- END ACTIVE-TEMPLATE -->`) naming skeleton, manifest, extension, compile command, fonts, and page limit. To switch back to stock templates, remove the managed block.
