<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./assets/banner-light.png">
  <img alt="placementkit: local toolkit and MCP server for student internship and job applications" src="./assets/banner-light.png" width="100%">
</picture>

<br>

[![npm](https://img.shields.io/npm/v/placementkit?style=flat-square&color=18191b&label=npm)](https://www.npmjs.com/package/placementkit)
[![CI](https://img.shields.io/github/actions/workflow/status/soumyachk101/placementkit/ci.yml?branch=main&style=flat-square&label=ci)](https://github.com/soumyachk101/placementkit/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-ff4a1f?style=flat-square&labelColor=18191b)](./LICENSE)

`placementkit` installs a set of Markdown agent skills, 19 zero-dependency Node.js CLI scripts, and a stdio MCP server into your coding agent so you can manage internships and job applications from one local `job-search/` folder.

Everything runs on Node.js 18+ with no external runtime packages and no vendor lock-in. Facts stay grounded in `job-search/profile.md`, postings and emails are treated as untrusted input, and you send every application yourself.

## Quick start

```bash
npx placementkit
```

In a terminal, that opens an interactive picker across 3 field kits, 11 modular skills, and 33 agent targets (`?` lists all targets, `/word` filters). In a non-interactive pipe, it prints help without writing files.

Install the full bundle into detected Claude Code, Codex, and OpenCode directories and scaffold `job-search/`:

```bash
npx placementkit install
```

Add one kit to the current project:

```bash
npx placementkit add discover --agent codex,cursor --dry-run
npx placementkit add discover --agent codex,cursor --yes
```

Scan a public ATS board for paid, remote 2027-batch internships:

```bash
npx placementkit internships --provider greenhouse --slug example-company --remote --paid --batch 2027 --digest
```

## Workflow

```mermaid
flowchart LR
  S["Setup\nprofile.md"] --> D["Discover\nPortals & ATS"]
  D --> G["Guard\nInjection & scams"]
  G --> R["Rank\nGates & rubric"]
  R --> A["Apply\nCV & cover letter"]
  A --> I["Interview\nPrep & mock"]
  I --> T["Track & sync\nCSV & HTML report"]
  T --> U["Upskill\nGaps & plan"]
```

Statuses in `job-search/applications.csv` follow one vocabulary:

`drafted` -> `applied` -> `interview` -> `offer` -> `hired` | `offer_declined` | `rejected` | `no_response` | `withdrawn`

### Scoring rubric

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/rubric-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./assets/rubric-light.png">
  <img alt="Fit ranking weights (30% technical, 25% experience, 15% behavioral, 30% career fit) and score bands (0-100)" src="./assets/rubric-light.png" width="100%">
</picture>

Hard gates run before scoring: work authorization (country-prefixed), permit hour/date limits, and required job languages. Location runs separately as `PASS`, `FLAG`, or `FAIL`.

## Internship Finder (new in v1.0.1)

`tools/ats-search.js` queries public, auth-free boards without API keys or scrapers:

- **Company boards:** `greenhouse`, `lever`, `ashby`
- **Public feeds:** `remotive`, `arbeitnow`

All sources in `job-search/watchlist.json` default to `enabled: false` until you opt in. Live requests validate board slugs, enforce SSRF/public-host DNS checks via `robots-check.js`, disallow redirects, time out after 15s, and cap bodies at 5 MB.

`tools/internship-guard.js` checks each posting before storage:

| Verdict | Triggered rules |
| --- | --- |
| `reject` (high) | `registration_fee`, `security_deposit`, `certificate_only`, `messaging_only_apply` (skipped by `--store` unless `--include-rejected`) |
| `caution` (medium or conflict) | `commission_only`, `unpaid_full_time`, `free_email_recruiter`, `mass_posting` (5+ cities), batch mismatch, stipend below floor, exam-window overlap, duration mismatch |
| `ok` | No red flags or blocking profile conflicts |

Optional student preferences live under **Internship preferences** in `job-search/profile.md`: graduation year/batch, exam windows, preferred duration, currency, minimum monthly stipend, and PPO preference.

## Field kits and skills

| Kit | Scope | Skills |
| --- | --- | --- |
| `discover` | Find, vet, and rank roles | `pk-setup`, `pk-scrape`, `pk-internships`, `pk-rank`, `pk-safety` |
| `apply` | Tailor CVs, cover letters, and pay benchmarks | `pk-apply`, `pk-salary` |
| `track` | Prep interviews, track outcomes, sync state, and map gaps | `pk-interview`, `pk-outcome`, `pk-upskill`, `pk-sync` |

<details>
<summary>All 11 modular skills</summary>

| Skill | What it does |
| --- | --- |
| `pk-setup` | Build, expand, or safely reset `job-search/profile.md` and `search-queries.md` |
| `pk-scrape` | Search job boards and local portal CLIs, deduplicate, and store new roles in `seen-jobs.json` |
| `pk-internships` | Fetch public ATS boards and feeds, flag fees/scams and exam/batch conflicts, export a digest |
| `pk-rank` | Score postings with hard gates and the 30/25/15/30 rubric |
| `pk-safety` | Strip hidden HTML/Unicode, flag prompt injection, check `robots.txt` and SSRF |
| `pk-apply` | Tailor CV, cover letter, and form answers from verified facts with a drafter-reviewer audit |
| `pk-salary` | Query, validate, and import CSV/TSV/`.xlsx` salary datasets into `salary-data.json` |
| `pk-interview` | Build stage-specific interview packs, STAR banks, and mock rounds |
| `pk-outcome` | Log statuses, draft follow-ups and thank-you notes, render HTML dashboards, print totals |
| `pk-upskill` | Build aggregate or single-posting gap heatmaps and study plans |
| `pk-sync` | Reconcile application emails with batch approval and plan filenames-only board syncs |

Pass `full` to `show` or `add` to select all 11 skills. Run `npx placementkit agents` to browse or search all 33 targets (`universal` writes to `.agents/skills`; Devin and Replit are project-only).

</details>

## Folders

Installing into a project scaffolds `job-search/` without overwriting existing files. Matching starter directories at the repository root hold `README.md` guides and `*.example.*` templates; `.gitignore` keeps real personal files private.

| Folder | Contents | Guide |
| --- | --- | --- |
| `cv/` | Tailored CV drafts (`main.tex`) and PDFs | [cv/README.md](./cv/README.md) |
| `cover-letters/` | Tailored cover letters (`cover.tex`) and PDFs | [cover-letters/README.md](./cover-letters/README.md) |
| `documents/` | Master CV, LinkedIn PDF, diplomas, references, projects, postings, application archives | [documents/README.md](./documents/README.md) |
| `company-research/` | 30-day cached company research JSON notes | [company-research/README.md](./company-research/README.md) |
| `internships/` | Watchlist template and internship search notes | [internships/README.md](./internships/README.md) |
| `email-sync/` | Normalized inbox JSON exports for `email-sync.js` | [email-sync/README.md](./email-sync/README.md) |
| `upskill/` | Saved skill-gap heatmaps and study plans | [upskill/README.md](./upskill/README.md) |

## CLI

| Command | Purpose |
| --- | --- |
| `npx placementkit` | Interactive picker on TTY; help only in a pipe |
| `npx placementkit list` | List field kits, modular skills, and full bundle |
| `npx placementkit agents [words]` | List or search 33 agent targets |
| `npx placementkit find <words>` | Search skill names and descriptions |
| `npx placementkit show <skill-or-kit>` | Print starter prompts (supports `full`) |
| `npx placementkit prompt <skill>` | Print skill body without frontmatter |
| `npx placementkit add <skill-or-kit> --agent <id[,id...]> [--dry-run \| --yes]` | Copy selected skills into the project and scaffold missing `job-search/` files |
| `npx placementkit install [--print-mcp-config]` | Install full bundle into detected Claude Code, Codex, and OpenCode dirs |
| `npx placementkit internships [args...]` | Run `tools/ats-search.js` |
| `npx placementkit portals [args...]` | Run `tools/portal-manager.js` |
| `npx placementkit mcp` | Start the local stdio MCP server (23 tools) |
| `npx placementkit doctor` | Check Node.js, Poppler, TeX, Bun, agent dirs, and `job-search/` |
| `npx placementkit validate [args...]` | Run `tools/validate-pkg.js` |

Nothing is written by `list`, `agents`, `find`, `show`, `prompt`, `help`, or opening the picker. Non-interactive `add` refuses home directories, filesystem roots, symlinked path segments, and existing skill directories.

## MCP server

Run `npx placementkit install --print-mcp-config` to print configs using your installed path, or paste a snippet below. Diagnostics go to `stderr`; `stdout` carries newline-delimited JSON-RPC 2.0 only.

<details>
<summary>Claude Code, Codex, and OpenCode snippets</summary>

Claude Code (`~/.claude.json` or `.mcp.json`):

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

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.placementkit]
command = "node"
args = ["/absolute/path/to/.codex/skills/placementkit/mcp/server.js"]
```

OpenCode (`opencode.json` or `~/.config/opencode/opencode.json`):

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

<details>
<summary>All 19 CLI tools under <code>tools/</code></summary>

| Tool | Purpose |
| --- | --- |
| `ats-search.js` | Public ATS/feed internship fetcher with SSRF checks, filters, dedup, and digest export |
| `internship-guard.js` | Stipend/batch/PPO parser, red-flag detector, and profile conflict checker |
| `job-key.js` | Canonical `company_title` keys, audits, and key migration |
| `scrape-state.js` | Scrape dedup (`candidates`), atomic storage (`store`), portal yield (`history`) |
| `rank-state.js` | Ranking batches (`candidates`), deadline sweeps (`sweep`), score/retry application (`apply`) |
| `posting-guard.js` | Hidden HTML/Unicode stripping and prompt-injection flagging |
| `robots-check.js` | RFC 9309 `robots.txt` checker with SSRF DNS guards |
| `fetch-page.js` | GET-only browser-header retry with pinned public DNS and size/timeout caps |
| `portal-manager.js` | Discover, audit, install (`--ignore-scripts`), toggle, and scaffold local portal plugins |
| `email-sync.js` | Conservative email classification and approved-only tracker updates |
| `pipeline-sync.js` | Idempotent external-board upsert plans with filenames-only privacy |
| `salary-lookup.js` | Fuzzy lookup, `--list-all`, and `--validate` for `job-search/salary-data.json` |
| `salary-import.js` | CSV, TSV, semicolon, and `.xlsx` importer with zip safety caps |
| `report-data.js` | Funnel metrics, timeline buckets, and rejection rates |
| `html-report.js` | Offline HTML dashboard generator |
| `search-stats.js` | Privacy-safe, name-free search totals |
| `verify-pdf.js` | Page count, ASCII date ranges, text layer, and `--contains` checks |
| `verify-layout.js` | Layout holes, crowding, stranded headings, and orphans via `pdftotext -bbox` |
| `validate-pkg.js` | Package metadata, `LICENSE`, frontmatter, links, `.gitignore`, and manifest checks |

</details>

## Requirements

- Node.js 18+ (zero external npm dependencies)
- Optional: LaTeX (`lualatex`, `xelatex`, or `pdflatex`) for CV and cover letter templates, Poppler (`pdftotext`, `pdfinfo`) for PDF/layout checks, Bun for third-party portal CLIs

Run `npx placementkit doctor` to inspect your setup.

## Contact

[contact@soumyachakraborty.dev](mailto:contact@soumyachakraborty.dev) · [GitHub Issues](https://github.com/soumyachk101/placementkit/issues)

## License

MIT © [Soumya Chakraborty](https://github.com/soumyachk101)
