---
name: pk-apply
description: Tailor a CV, resume, cover letter, and application form answers for one guarded job posting using grounded facts from job-search/profile.md and a drafter-reviewer audit. Use when applying to a role, drafting tailored documents, or verifying compiled PDF page limits and layout.
---

# Tailor honest, submission-ready applications

Draft tailored materials strictly from verified records, then pause for human submission. If bundled with full `placementkit`, also follow `skill/references/cv-and-cover-letter.md`; otherwise follow the standalone workflow below.

## Hard rules

- Ground every date, title, employer, degree, metric, and URL in the union of `job-search/profile.md`, the master CV, and `job-search/documents/`. Never fabricate achievements or keyword-stuff missing skills.
- Keep the active CV template layout intact (`templates/cv/main.tex` and `templates/cover-letter/cover.tex` by default, or any active custom template under `job-search/templates/`). Keep URLs clickable and visible as literal text.
- Stop at ready-to-submit drafts. Never send emails or submit application forms automatically.

## Workflow

1. Confirm the posting has been fetched and passed `tools/posting-guard.js` (via `pk-safety`), and verify eligibility gates and optional salary benchmarks (`pk-salary`).
2. Save outputs under `job-search/cv/main_<company>_<role><ext>` and `job-search/cover-letters/cover_<company>_<role><ext>`, deriving `<company>_<role>` with `folderName()` rules (lowercase, underscores).
3. Draft both files: keep the CV in `profile.md`'s `CV language`, match the cover letter to the posting's language (250 to 300 words, 1 page), address every requirement truthfully, and avoid filler, cliches, and em-dashes.
4. Run a fresh-eyes review pass auditing: 3-source factual grounding, missed requirements, company-specific angles (verified from official pages), tone, and echo-trap phrasing. Apply only verified edits.
5. Compile PDFs if LaTeX/Typst is available and run layout checks:
   `node tools/verify-pdf.js <file.pdf> --max-pages 2`
   `node tools/verify-layout.js <file.pdf>`
6. Archive the guarded posting, drafts, and initial `outcome.md` under `job-search/documents/applications/<company>_<role>/`.

## Handoff

Present file paths, page-check results, requirement coverage summary, any grounding warnings, and ready-to-paste form answers for the user to review and submit.

## Example

Use pk-apply. Tailor my CV and cover letter for the attached guarded backend intern posting, run a grounding audit against profile.md, and stop with review-ready drafts.
