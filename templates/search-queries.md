# Search Queries

<!-- Customize placeholders with your real target functions, stack, cities, and languages. -->

## Local portal CLIs

During the Scrape stage, placementkit checks `job-search/portals/<name>/` for any local portal CLIs you have set up and runs enabled portals first. You do not need a matching `site:` line below for those CLIs to run.

The `site:` blocks are the WebSearch fallback for boards without a local CLI, company career pages, and failed CLI runs.

## Search Boards

Student and early-career boards:
- `internshala.com` - internships and fresher roles
- `unstop.com` - campus hiring, internships, and hackathons
- `devpost.com` - hackathons, builder programs, and project bounties
- `wellfound.com/jobs` - startup roles and founding-team internships
- `peerlist.io/jobs` - developer and design roles from active product teams

General and freelance boards:
- `linkedin.com/jobs` - wide role coverage filtered by city, country, or remote
- `contra.com` - project-based and independent contract work
- `twine.net` - freelance creative, product, and engineering gigs

Direct employer pages:
- Company career sites and known ATS hosts via `site:` queries

## Query Rules

Each priority group below has two blocks:
- **Plain terms (portal CLIs):** one query per line, no `OR`, no `site:`, no location text (pass location via the portal CLI's location flag unless that portal's docs require it inside the query).
- **WebSearch-only (`site:` fallback):** Google syntax (`site:`, quotes, `OR`) used only for web search, never passed to a local CLI.

**Group by function, not literal job title.** Employers label identical work differently (for example, "Frontend Intern", "UI Engineer", and "Product Engineering Intern"). Name each priority after the work itself and list multiple realistic titles inside it.

**Language scope:** write every priority group in every language listed in the Languages table of `job-search/profile.md`. Translate terms naturally instead of word-for-word. A posting that requires a language you have not declared as a job condition is excluded before scoring; a posting that asks for a higher level in a language you do work in is flagged for your review rather than excluded. Postings merely written in another language that do not require it on the job remain eligible.

**Recency filter (14 days):** include only postings published within the last 14 days via the portal's native recency flag or client-side date filtering. A future deadline does not bypass the 14-day discovery window (deadline expiry and urgency are scored later during ranking). If no publish date is available, keep the posting and mark it `date unknown`.

## Priority Groups

### Priority 1: [PRIMARY_FUNCTION]

Your strongest and highest-priority line of work.

#### Plain terms (portal CLIs)

```text
[PRIMARY_TITLE_1]
[PRIMARY_TITLE_2]
[CORE_SKILL] intern
```

#### WebSearch-only (`site:` fallback)

```text
site:linkedin.com/jobs ("[PRIMARY_TITLE_1]" OR "[PRIMARY_TITLE_2]") "[CITY_OR_REMOTE]"
site:wellfound.com/jobs "[PRIMARY_TITLE_1]" "[CORE_SKILL]"
site:peerlist.io/jobs "[CORE_SKILL]" ("[PRIMARY_TITLE_1]" OR intern)
site:internshala.com "[PRIMARY_FUNCTION_KEYWORD]" [CITY_OR_REMOTE]
site:unstop.com "[PRIMARY_TITLE_1]" (internship OR hiring)
```

### Priority 2: [DOMAIN_OR_STACK_SPECIALTY]

Roles centered on your deepest technical stack, coursework, or project domain.

#### Plain terms (portal CLIs)

```text
[SPECIALTY_KEYWORD_1]
[SPECIALTY_KEYWORD_2]
[SPECIALTY_KEYWORD_1] engineer
```

#### WebSearch-only (`site:` fallback)

```text
site:linkedin.com/jobs "[SPECIALTY_KEYWORD_1]" ("[CITY]" OR remote) "[COUNTRY]"
site:wellfound.com/jobs "[SPECIALTY_KEYWORD_1]" ("[SPECIALTY_KEYWORD_2]" OR intern)
site:peerlist.io/jobs "[SPECIALTY_KEYWORD_2]"
site:internshala.com "[SPECIALTY_KEYWORD_1]"
```

### Priority 3: [ADJACENT_FUNCTION]

Closely related roles where your existing proof transfers cleanly.

#### Plain terms (portal CLIs)

```text
[ADJACENT_TITLE_1]
[ADJACENT_TITLE_2]
[ADJACENT_TITLE_1] intern
```

#### WebSearch-only (`site:` fallback)

```text
site:linkedin.com/jobs ("[ADJACENT_TITLE_1]" OR "[ADJACENT_TITLE_2]") "[CORE_SKILL]" "[COUNTRY]"
site:wellfound.com/jobs "[ADJACENT_TITLE_1]" remote
site:unstop.com "[ADJACENT_TITLE_1]" OR "[ADJACENT_TITLE_2]"
```

### Priority 4: Contracts, Hackathons, and Company Career Pages

Broader net for flexible paid projects, hiring challenges, and direct teams you want to target.

#### Plain terms (portal CLIs)

```text
[CORE_SKILL] developer
freelance [CORE_SKILL]
software intern
```

#### WebSearch-only (`site:` fallback)

```text
site:contra.com "[CORE_SKILL]" (developer OR engineer)
site:twine.net "[CORE_SKILL]" (developer OR freelance)
site:devpost.com "[DOMAIN_OR_STACK_KEYWORD]" (hackathon OR hiring)
site:[TARGET_COMPANY_DOMAIN]/careers ("[PRIMARY_TITLE_1]" OR intern)
```

## Location and Remote Tiers

Define clear buckets so discovery and ranking apply location rules consistently:
- **Tier 1 (Preferred):** Remote (compatible time zone / async) or `[HOME_CITY]`
- **Tier 2 (Acceptable):** `[NEARBY_AREA_1]`, `[NEARBY_AREA_2]` (within comfortable commute)
- **Tier 3 (Borderline):** `[BORDERLINE_AREA]` (note transit time, e.g., ~60-90 min each way)
- **Tier 4 (Exclude):** `[OUT_OF_RANGE_AREAS]` or relocation without visa/housing support

## Focused Search Overrides

When running a narrower search (for example, only summer remote internships or a single stack), pick the matching priority group and add 2-3 temporary terms for that run without overwriting your baseline blocks above.
