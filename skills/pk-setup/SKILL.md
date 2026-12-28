---
name: pk-setup
description: Build, expand, or safely reset a student or new-grad job search profile under job-search/profile.md and search-queries.md using documents, a CV paste, or a short interview. Use when starting a job search, updating skills or work authorization, or adding target roles.
---

# Build a verified job search profile

Create the single source of truth that every later stage reads. If bundled with full `placementkit`, also follow `skill/references/setup-and-profile.md`; otherwise follow the rules below standalone.

## Hard rules

- Only record confirmed facts from the user's CV, `job-search/documents/`, or explicit chat answers. Never invent dates, metrics, coursework, or visa status.
- Keep `job-search/` private and gitignored. Never commit or push personal records.
- Confirm before resetting or overwriting an existing profile. Profile expansion is additive only.

## Workflow

1. Check `job-search/profile.md`. If it already has real content, switch to additive expansion unless the user asks for a reset.
2. Pick the fastest source path: scan `job-search/documents/` (CV, diplomas, project notes, transcripts), parse a pasted master CV, or run a concise conversational interview.
3. Record confirmed stack, shipped projects with measurable outcomes, degrees and dates, languages with honest levels, work authorization/permit limits, location preferences, target roles, dealbreakers, and `CV language`.
4. Write `job-search/search-queries.md` with plain-term board queries and `site:` fallback queries derived from the confirmed profile.
5. Summarize any missing gaps (such as graduation date, notice period, or authorization window) as a short checklist for the user to confirm.

## Handoff

Return the files created or updated, confirmed constraints, and any open questions before moving to `pk-scrape`.

## Example

Use pk-setup. Build my job-search/profile.md and search-queries.md from the CV I pasted below, targeting Summer 2027 backend internships in Berlin and remote EU roles.
