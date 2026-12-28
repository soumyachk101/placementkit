<div align="center">

# placementkit

**Run your internship and job search from your AI coding agent.**

Zero-dependency skill suite, CLI toolkit, and stdio MCP server for students and new grads.<br>
Works with Claude Code, Codex, OpenCode, Cursor, Antigravity, Gemini CLI, and 27 more agents.

[![npm version](https://img.shields.io/npm/v/placementkit?style=flat-square&color=1e40af)](https://www.npmjs.com/package/placementkit)
[![CI](https://img.shields.io/github/actions/workflow/status/soumyachk101/placementkit/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/soumyachk101/placementkit/actions/workflows/ci.yml)
[![Node.js >=18](https://img.shields.io/badge/node-%3E%3D18-16a34a?style=flat-square)](https://nodejs.org/)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-0f172a?style=flat-square)](./package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-475569?style=flat-square)](./LICENSE)

[Quick start](#quick-start) · [Workflow](#workflow) · [Internship Finder](#internship-finder) · [Field kits](#field-kits-and-modular-skills) · [Workspace](#workspace-and-starter-folders) · [CLI](#cli-commands) · [MCP setup](#mcp-server-setup) · [Tools](#tools)

</div>

---

| Kits | Modular skills | Agent targets | MCP tools | CLI helpers | Runtime deps |
| :---: | :---: | :---: | :---: | :---: | :---: |
| **3** | **11** | **33** | **23** | **19** | **0** |

> [!NOTE]
> **New in v1.0.1:** Public, auth-free **Internship Finder** (Greenhouse, Lever, Ashby, Remotive, Arbeitnow) with student scam/fee screening and exam-window/batch conflict checks, plus documented starter folders (`cv/`, `cover-letters/`, `documents/`, `company-research/`, `upskill/`, `internships/`, `email-sync/`) with schema-matched `*.example.*` templates.

## Why students use placementkit

Applying takes hours of repetitive filtering, checking, and rewriting. `placementkit` handles the mechanical steps while keeping every claim grounded in your real record and keeping every outbound send under your control.

- **Built around student constraints:** graduation batch filters, exam-window overlap warnings, stipend floors, duration ranges, PPO checks, permit timing limits, and 1-page or 2-page CVs.
- **Safety before evaluation:** postings, fetched pages, ATS payloads, and emails are treated as untrusted data. `posting-guard.js` strips hidden HTML and flags prompt injection; `internship-guard.js` flags registration fees, deposits, certificate-only roles, and messaging-only links.
- **Zero lock-in, zero dependencies:** plain Node.js 18+ CommonJS scripts with no API keys, no external runtime packages, and no vendor-specific plugins required.
- **Local-first privacy:** personal files, trackers, and salary datasets stay inside `job-search/` on your machine and stay ignored by Git.

## Quick start

Open the interactive picker in any terminal:

```bash
npx placementkit
```

Choose a field kit, `full`, or any `pk-*` skill, pick one or more of the 33 built-in agents (type `?` to list all or `/word` to search), choose `project` or `global` scope, preview exact paths, and confirm before anything writes. In a non-interactive pipe, `npx placementkit` prints help without touching disk.

Install the full bundle (main skill, references, subagent briefs, CLI helpers, templates, MCP server, and plugin manifest) into detected Claude Code, Codex, and OpenCode folders and scaffold `job-search/`:

```bash
npx placementkit install
```

Or preview and add a single kit into the current project:

```bash
npx placementkit add discover --agent codex,cursor --dry-run
npx placementkit add discover --agent codex,cursor --yes
```

Scan public ATS boards for paid, remote internships:

```bash
npx placementkit internships --provider greenhouse --slug example-company --remote --paid --batch 2027 --digest
```

### Talk to your agent

| Stage | Prompt |
| --- | --- |
| Setup | `Set up my profile from job-search/documents/` |
| Internships | `Scan my enabled watchlist boards for paid remote 2027-batch internships from the last 14 days.` |
| Portal search | `Find remote full-stack internships posted in the last 14 days and deduplicate against seen-jobs.json.` |
| Rank | `Rank my scraped roles and show the shortlist with eligibility checks.` |
| Apply | `Tailor my CV and cover letter honestly for this posting: <link>` |
| Interview | `Prep me for tomorrow's technical interview at Acme.` |
| Follow-up | `Draft follow-ups for applications quiet for 10+ days.` |
| Upskill | `Build my upskill plan from my tracked jobs.` |

## Workflow

Every stage reads only the files it needs and hands off cleanly to the next stage.

```mermaid
flowchart LR
  A["1. Setup\nprofile.md & documents/"] --> B["2. Discover\nPortals + Public ATS"]
  B --> C["3. Guard\nposting-guard + internship-guard"]
  C --> D["4. Rank\nGates + 30/25/15/30 rubric"]
  D --> E["5. Apply\nGrounded CV, cover letter, PDF checks"]
  E --> F["6. Interview\nStage packs & mock rounds"]
  F --> G["7. Track & Sync\nOutcomes, email/board sync, HTML report"]
  G --> H["8. Upskill\nGap heatmap & study plan"]
```

1. **Setup & profile:** build or refresh `job-search/profile.md` from documents, a CV paste, or a short interview, capturing work authorization, permit timing, languages, and internship preferences.
2. **Portal search & ATS discovery:** search LinkedIn, Wellfound, Peerlist, Internshala, Unstop, Contra, Twine, Devpost, local audited portal plugins, and auth-free ATS JSON boards with strict deduplication before storing.
3. **Fit ranking:** hard gates first (eligibility, permit timing, languages), then a weighted 30/25/15/30 rubric with location pass/fail, 7-day deadline urgency, 30-day staleness flags, and a 3-attempt/48h retry floor.
4. **CV, cover letter, and forms:** drafter-reviewer flow with a 3-source factual grounding audit, echo-trap filter (keeps hard keywords, removes copied phrasing), ASCII date-range checks, LaTeX/custom-template compilation, and optional Poppler ATS layout checks. You press submit.
5. **Interview prep:** stage-specific prep packs built from the exact archived posting, submitted drafts, prior feedback, and verified company research, plus one-question-at-a-time mock interviews.
6. **Outcome tracking, sync, and reporting:** canonical statuses, follow-ups (10+ days quiet, max 2), thank-you notes, 60-day stale sweeps, provider-neutral email/board sync (explicit approval before writes; filenames only externally), offline HTML dashboards, and privacy-safe totals.
7. **Salary benchmarking (optional):** query or import your own CSV, TSV, semicolon, or `.xlsx` salary datasets into `job-search/salary-data.json`.
8. **Upskill planning:** build aggregate (tracked + ranked >= 45) or single-posting gap heatmaps paired with web-verified current resources and a dependency-ordered study order.

## Internship Finder

Discover student internships, co-ops, and apprenticeships without API keys or scrapers using `tools/ats-search.js` and `tools/internship-guard.js` (or `npx placementkit internships`).

- **Supported public sources:** `greenhouse`, `lever`, `ashby` company boards plus `remotive` and `arbeitnow` public feeds. All sources in `job-search/watchlist.json` start disabled until you opt in.
- **Network safety:** strict slug validation, SSRF/public-host DNS checks via `robots-check.js`, `redirect: "error"`, 15s timeout, and 5 MB response cap.
- **Student safety verdicts:**
  - `reject` (high severity): registration/training/onboarding fees, security/kit deposits, certificate-only terms, or Telegram/WhatsApp-only apply links (skipped by `--store` by default).
  - `caution` (medium severity or conflict): commission-only pay, unpaid full-time roles, free-email recruiters, mass multi-city postings (5+ cities), batch mismatch, stipend below floor, exam-window overlap, or duration mismatch.
  - `ok`: no red flags or blocking profile conflicts detected.
- **Output:** deduplicates against `job-search/seen-jobs.json`, stores clean items with `--store`, and writes an atomic markdown digest to `job-search/reports/internship-digest.md` with `--digest`.

Configure optional preferences under **Internship preferences** in `job-search/profile.md`: graduation year/batch, exam windows, preferred duration, currency, minimum monthly stipend, and PPO preference.

## Field kits and modular skills

Install everything with `npx placementkit install`, or pick only what you need with `npx placementkit add <skill-or-kit> --agent <id>`.

| Kit | Goal | Skills |
| --- | --- | --- |
| `discover` | Find, vet, and rank roles that match your real record | `pk-setup`, `pk-scrape`, `pk-internships`, `pk-rank`, `pk-safety` |
| `apply` | Tailor CVs, cover letters, and pay benchmarks honestly | `pk-apply`, `pk-salary` |
| `track` | Prep interviews, track outcomes, sync state, and close gaps | `pk-interview`, `pk-outcome`, `pk-upskill`, `pk-sync` |

<details>
<summary><strong>View all 11 modular skills</strong></summary>

| Skill | Purpose |
| --- | --- |
| `pk-setup` | Build, expand, or safely reset `job-search/profile.md` and `search-queries.md` from documents, a CV paste, or an interview |
| `pk-scrape` | Search job boards and local portal CLIs, deduplicate with canonical keys, and store new roles in `seen-jobs.json` |
| `pk-internships` | Fetch public auth-free ATS boards and feeds, screen fees/scams and exam/batch conflicts, and export a digest |
| `pk-rank` | Score scraped postings with hard gates and a weighted five-dimension rubric |
| `pk-safety` | Guard postings and fetched pages against prompt injection, invisible Unicode, homoglyphs, `robots.txt` blocks, SSRF, and 403 WAFs |
| `pk-apply` | Tailor a CV, cover letter, and form answers for one guarded posting with a drafter-reviewer audit |
| `pk-salary` | Look up, validate, and import bring-your-own pay data from CSV, TSV, or `.xlsx` into `salary-data.json` |
| `pk-interview` | Build stage-specific interview packs, STAR story banks, technical drills, company notes, and mock interviews |
| `pk-outcome` | Track statuses, draft follow-ups and thank-you notes, build offline HTML dashboards, and report privacy-safe totals |
| `pk-upskill` | Analyze skill gaps across tracked/ranked roles or one posting into a heatmap and study plan |
| `pk-sync` | Reconcile application emails with batch approval and compute idempotent, filenames-only board sync plans |

Use `full` with `show` or `add` to select all 11 modular skills at once.

</details>

Run `npx placementkit agents` to browse or search all 33 built-in agent targets (Claude Code, Codex, Cursor, OpenCode, Antigravity, Gemini CLI, GitHub Copilot, Windsurf, Kiro CLI, and 24 more). Use `universal` for `.agents/skills`. Devin and Replit are project-only.

## Workspace and starter folders

Installing into a project scaffolds `job-search/` without overwriting existing user files. The repository root also includes matching starter folders, each with a `README.md` guide and schema-matched `*.example.*` templates while `.gitignore` keeps personal files private.

| Folder | Role | Starter guide |
| --- | --- | --- |
| `cv/` | Tailored CV sources (`main.tex`) and compiled PDFs | [cv/README.md](./cv/README.md) |
| `cover-letters/` | Tailored cover letters (`cover.tex`) and compiled PDFs | [cover-letters/README.md](./cover-letters/README.md) |
| `documents/` | Master CV, LinkedIn export, diplomas, references, projects, saved postings, and per-application archives | [documents/README.md](./documents/README.md) |
| `company-research/` | 30-day cached company research JSON notes | [company-research/README.md](./company-research/README.md) |
| `internships/` | Watchlist template and internship search notes | [internships/README.md](./internships/README.md) |
| `email-sync/` | Normalized inbox JSON exports for `email-sync.js` | [email-sync/README.md](./email-sync/README.md) |
| `upskill/` | Saved skill-gap heatmaps and study plans | [upskill/README.md](./upskill/README.md) |

<details>
<summary><strong>Full <code>job-search/</code> directory tree</strong></summary>

```text
job-search/
  profile.md                    # Source of truth: stack, proof, auth, languages, internship prefs
  search-queries.md             # Plain-term CLI queries + site: fallback queries
  watchlist.json                # Public ATS boards & feeds watchlist (disabled by default)
  applications.csv              # Canonical 14-column tracker
  applications.md               # Human-readable tracker summary
  seen-jobs.json                # Deduplicated scrape & rank history
  email-sync-state.json         # Optional email sync checkpoint (processed IDs only)
  pipeline-sync-state.json      # Optional external board sync checkpoint
  salary-data.json              # Optional private compensation dataset (BYO)
  portals/                      # Optional audited local portal CLIs
  templates/
    cv/                         # Custom CV templates
    cover-letters/              # Custom cover letter templates
  cv/                           # Tailored CV drafts (starter main.tex) & PDFs
  cover-letters/                # Tailored cover letter drafts (starter cover.tex) & PDFs
  company-research/             # 30-day company research cache
  internships/                  # Internship notes & manual snapshots
  email-sync/                   # Normalized inbox JSON snapshots
  reports/                      # Offline HTML dashboards & internship-digest.md
  upskill/                      # Saved skill-gap reports
  documents/
    README.md
    cv/, linkedin/, diplomas/, references/, projects/, postings/
    applications/<company>_<role>/
```

</details>

## CLI commands

| Command | Purpose |
| --- | --- |
| `npx placementkit` | Open the interactive skill/kit picker in a TTY (prints help in a pipe without writing files) |
| `npx placementkit list` | List the 3 field kits, 11 modular skills, and full bundle option |
| `npx placementkit agents [words]` | List or search all 33 built-in agent targets and IDs |
| `npx placementkit find <words>` | Search modular skill names and descriptions |
| `npx placementkit show <skill-or-kit>` | Print starter prompts for a skill, kit, or `full` |
| `npx placementkit prompt <skill>` | Print a skill's instructions without YAML frontmatter |
| `npx placementkit add <skill-or-kit> --agent <id[,id...]> [--dry-run \| --yes]` | Preview or copy skills into the current project and scaffold missing `job-search/` files |
| `npx placementkit install [--print-mcp-config]` | Install the full bundle into detected Claude Code, Codex, and OpenCode dirs and scaffold `job-search/` |
| `npx placementkit internships [args...]` | Run `tools/ats-search.js` (public ATS/feed discovery, scam guard, digest) |
| `npx placementkit portals [args...]` | Run `tools/portal-manager.js` (`list`, `audit`, `install`, `enable`, `disable`, `create`) |
| `npx placementkit mcp` | Start the local stdio MCP server (no stdout banner) |
| `npx placementkit doctor` | Check Node.js, Poppler, TeX, Bun, detected agent dirs, and `job-search/` status |
| `npx placementkit validate [args...]` | Run `tools/validate-pkg.js` package integrity and link checks |
| `npx placementkit --help` / `--version` | Show CLI usage or print package version |

Nothing is written by `list`, `agents`, `find`, `show`, `prompt`, `help`, or opening the picker. Non-interactive `add` refuses home directories, filesystem roots, symlinked path segments, and existing skill directories, and deduplicates shared destinations such as `.agents/skills`.

## MCP server setup

Print ready-to-paste snippets with your exact installed path:

```bash
npx placementkit install --print-mcp-config
```

<details>
<summary><strong>Claude Code, Codex, and OpenCode config snippets</strong></summary>

**Claude Code (`~/.claude.json` or `.mcp.json`):**

```json
{
  "mcpServers": {
    "placementkit": {
      "command": "node",
      "args": ["/absolute/path/to/.claude/skills/placementkit/mcp/server.js"]
    }
  }
}
```

**Codex (`~/.codex/config.toml`):**

```toml
[mcp_servers.placementkit]
command = "node"
args = ["/absolute/path/to/.codex/skills/placementkit/mcp/server.js"]
```

**OpenCode (`opencode.json` or `~/.config/opencode/opencode.json`):**

```json
{
  "mcp": {
    "placementkit": {
      "type": "local",
      "command": ["node", "/absolute/path/to/.config/opencode/skills/placementkit/mcp/server.js"],
      "enabled": true
    }
  }
}
```

</details>

All diagnostics write to `stderr`; `stdout` carries newline-delimited JSON-RPC 2.0 only. You can also launch the server directly with `npx placementkit mcp`.

## Tools

All 19 zero-dependency CLI helpers install beside the skill and run via `node <skill-dir>/tools/<name>.js` (most accept `--root <workspace>`).

<details>
<summary><strong>View all 19 CLI tools</strong></summary>

| Tool | Purpose |
| --- | --- |
| `ats-search.js` | Fetch public auth-free ATS boards and feeds (Greenhouse, Lever, Ashby, Remotive, Arbeitnow) with SSRF checks, filters, dedup, and digest export |
| `internship-guard.js` | Parse stipend, mode, duration, batch, and PPO; flag student scam/fee red flags and profile conflicts |
| `job-key.js` | Generate canonical `company_title` keys, audit state drift, and migrate keys safely (`--audit --migrate`) |
| `scrape-state.js` | Deduplicate search hits (`candidates`), store atomically (`store`), and inspect portal yield (`history`) |
| `rank-state.js` | Pull ranking batches (`candidates`), sweep deadlines (`sweep`), and apply weighted scores and retry floors (`apply`) |
| `posting-guard.js` | Strip hidden HTML and invisible Unicode; flag instruction-shaped lines, hidden URLs, and homoglyphs |
| `robots-check.js` | Check RFC 9309 `robots.txt` with SSRF guards for `*`, `placementkit-fetch`, and `Claude-User` |
| `fetch-page.js` | Retry pages with GET-only browser headers, `robots.txt` checks on every hop, pinned public DNS, and size/time caps |
| `portal-manager.js` | Discover, audit, install (`--ignore-scripts`), toggle, and scaffold local portal plugins |
| `email-sync.js` | Classify exported application emails conservatively and apply approved tracker updates only |
| `pipeline-sync.js` | Compute idempotent external-board upsert plans with tracker-wins rules and filenames-only privacy |
| `salary-lookup.js` | Run fuzzy company lookup, `--list-all`, and `--validate` on private `job-search/salary-data.json` |
| `salary-import.js` | Convert CSV, TSV, semicolon, or `.xlsx` salary datasets to JSON with zip safety caps |
| `report-data.js` | Compute funnel rates, timeline buckets, and rejection rates from `applications.csv` and `outcome.md` |
| `html-report.js` | Render a self-contained offline HTML dashboard (`job-search/reports/application-dashboard.html`) |
| `search-stats.js` | Print privacy-safe, name-free search totals |
| `verify-pdf.js` | Check page counts, raw ASCII date ranges, text layer, and `--contains` terms (uses Poppler when available) |
| `verify-layout.js` | Check holes, sparse pages, footer crowding, stranded headings, and orphaned entries via `pdftotext -bbox` |
| `validate-pkg.js` | Validate package metadata, `LICENSE`, frontmatter, markdown links, `.gitignore`, lifecycle scripts, and portal manifests |

</details>

## Rules it follows

- Uses only verified facts from `job-search/profile.md` and master documents. Never invents skills, numbers, dates, or eligibility.
- Prioritizes targeted, grounded applications over copy-paste volume.
- Leaves every outbound send (applications, follow-ups, thank-you notes) to you.
- Keeps personal state local in `job-search/`. Optional external-board sync sends filenames only.
- Treats postings, fetched HTML, ATS responses, and emails as untrusted data.
- Audits local portal plugins for lifecycle scripts and unsafe config files before installing dependencies.

## Requirements

- **Core:** Node.js 18+ (zero external npm dependencies)
- **Agent:** any of the 33 built-in agent targets for modular skills, or Claude Code / Codex / OpenCode for the full bundle + MCP installer
- **Optional:**
  - LaTeX (`lualatex`, `xelatex`, or `pdflatex`) to compile CV and cover letter templates, or Typst for custom `.typ` templates
  - Poppler (`pdftotext` and `pdfinfo`) for `verify-pdf.js` and `verify-layout.js` (degrades gracefully if absent)
  - Bun for optional third-party portal CLIs (`portal-manager.js` also supports `npm install --ignore-scripts`)

Run `npx placementkit doctor` to check what is installed on your machine.

## Contact

Questions, bug reports, or feedback: [contact@soumyachakraborty.dev](mailto:contact@soumyachakraborty.dev) or [GitHub Issues](https://github.com/soumyachk101/placementkit/issues).

## License

MIT © [Soumya Chakraborty](https://github.com/soumyachk101) · [contact@soumyachakraborty.dev](mailto:contact@soumyachakraborty.dev)
