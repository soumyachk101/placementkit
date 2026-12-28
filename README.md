# placementkit

Your AI agent, running your internship and job search.

placementkit is a skill, plugin, local Node.js toolkit, and stdio MCP server for AI coding agents. Install it once, build your profile, and your agent runs the repetitive parts of applying: searching boards, deduplicating and ranking postings, tailoring your CV and cover letter, prepping interviews, tracking outcomes, syncing status updates safely, benchmarking pay, and mapping skill gaps.

Built for students and new grads. Exam weeks, permit hour caps, stipend filters, remote-only searches, hackathon wins, and 1-page or 2-page CVs — it gets it.

## Quick start

```bash
npx placementkit
```

In a terminal, that opens an interactive picker to choose a field kit, `full`, or any individual `pk-*` skill, pick one or more of the 33 built-in agent targets (type `?` to list all or `/word` to search), choose `project` or `global` scope, preview exact paths, and confirm before anything is written. In a pipe or non-interactive shell, `npx placementkit` prints help without touching disk.

To install the complete bundle (main skill, references, subagent briefs, CLI tools, starter templates, MCP server, and plugin manifest) into detected Claude Code, Codex, and OpenCode folders and scaffold `job-search/` in one step:

```bash
npx placementkit install
```

Or preview and add a modular field kit to the current project:

```bash
npx placementkit add discover --agent codex,cursor --dry-run
npx placementkit add discover --agent codex,cursor --yes
```

Installing into a project scaffolds `job-search/` without overwriting existing files:

```
job-search/
  profile.md                    <- your record: stack, proof, auth, languages, targets, internship prefs
  search-queries.md             <- plain-term CLI queries + site: fallback queries
  watchlist.json                <- public ATS boards & feeds watchlist (all disabled by default)
  applications.csv              <- canonical 14-column tracker (read by tools)
  applications.md               <- quick markdown summary table
  seen-jobs.json                <- deduplicated scrape & rank history (created on search)
  email-sync-state.json         <- optional email sync checkpoint (processed IDs only)
  pipeline-sync-state.json      <- optional external tracker sync checkpoint
  salary-data.json              <- optional private compensation benchmarks (BYO)
  portals/                      <- optional user-added local portal CLIs
  templates/
    cv/                         <- optional custom CV templates
    cover-letters/              <- optional custom cover letter templates
  cv/                           <- tailored CV sources (starter main.tex) & compiled PDFs
  cover-letters/                <- tailored cover letter sources (starter cover.tex) & compiled PDFs
  company-research/             <- 30-day cached company research notes
  internships/                  <- saved internship search notes or manual snapshots
  email-sync/                   <- optional exported inbox JSON snapshots for email-sync.js
  reports/                      <- offline HTML dashboards & internship-digest.md
  upskill/                      <- saved skill-gap & learning-plan reports
  documents/
    README.md                   <- folder layout & subfolder naming rules
    cv/                         <- master resumes / exports
    linkedin/                   <- LinkedIn exports
    diplomas/                   <- transcripts, degrees, certificates
    references/                 <- reference letters
    projects/                   <- project notes & write-ups
    postings/                   <- saved posting copies
    applications/               <- archived postings, submitted drafts, prep, outcome.md
```

The repository root also includes matching starter directories (`cv/`, `cover-letters/`, `documents/{cv,linkedin,diplomas,references,projects,postings,applications}/`, `company-research/`, `upskill/`, `internships/`, `email-sync/`), each documented with a `README.md` and schema-matched `*.example.*` templates while `.gitignore` keeps any real personal files private.

Talk to your agent to start or jump straight into any stage:

> Set up my profile from `job-search/documents/`

> Find remote full-stack internships posted in the last 14 days

> Rank my scraped jobs and show the shortlist

> Apply to this posting: <link>

> Prep me for tomorrow's technical interview at Acme

> Draft follow-ups for applications quiet for 10+ days

> Build my upskill plan from my tracked jobs

## Field kits and modular skills

Install the whole bundle with `npx placementkit install`, or pick only what you need across 3 field kits and 11 modular skills (run `npx placementkit list` anytime):

### Field kits (3)

| Kit | Goal | Skills |
|---|---|---|
| `discover` | Find, check, and rank roles that fit your real record. | `pk-setup`, `pk-scrape`, `pk-internships`, `pk-rank`, `pk-safety` |
| `apply` | Tailor CVs, cover letters, and pay benchmarks honestly. | `pk-apply`, `pk-salary` |
| `track` | Prep interviews, track outcomes, sync state, and close skill gaps. | `pk-interview`, `pk-outcome`, `pk-upskill`, `pk-sync` |

### Modular skills (11)

| Skill | What it does |
|---|---|
| `pk-setup` | Build, expand, or safely reset `job-search/profile.md` and `search-queries.md` from documents, a CV paste, or a short interview |
| `pk-scrape` | Search job boards and local portal CLIs, deduplicate with canonical job keys, and store new roles in `job-search/seen-jobs.json` |
| `pk-internships` | Discover internships from public auth-free ATS boards (Greenhouse, Lever, Ashby) and feeds (Remotive, Arbeitnow), flag fees/scams and exam/batch conflicts, and export a digest |
| `pk-rank` | Score scraped postings with eligibility, permit timing, and language hard gates plus a weighted five-dimension rubric |
| `pk-safety` | Guard postings and fetched pages against hidden prompt injection, invisible Unicode, homoglyphs, `robots.txt` blocks, SSRF, and 403 WAFs |
| `pk-apply` | Tailor a CV, resume, cover letter, and form answers for one guarded posting using grounded facts and a drafter-reviewer audit |
| `pk-salary` | Look up, validate, and import bring-your-own pay benchmark datasets from CSV, TSV, or `.xlsx` into `job-search/salary-data.json` |
| `pk-interview` | Prepare stage-specific interview packs, STAR story banks, technical drills, company notes, and mock interviews |
| `pk-outcome` | Track application statuses, draft follow-ups and thank-you notes, sweep stale apps, build HTML dashboards, and report privacy-safe totals |
| `pk-upskill` | Analyze skill gaps across tracked/ranked roles or one guarded posting into a prioritized heatmap and study plan |
| `pk-sync` | Reconcile application emails with explicit batch approval and build idempotent external-board upsert plans using filenames only |

Use `full` with `show` or `add` to select all 11 modular skills at once.

`placementkit` ships with 33 built-in coding-agent targets (Claude Code, Codex, Cursor, OpenCode, Antigravity, Gemini CLI, GitHub Copilot, Windsurf, Kiro CLI, and 24 more — run `npx placementkit agents` to browse or search). Use `universal` when you want the shared `.agents/skills` folder, and note that Devin and Replit are project-only.

## CLI commands

| Command | Purpose |
|---|---|
| `npx placementkit` | Open the interactive skill/kit picker in a TTY (prints help in a non-interactive pipe without writing files) |
| `npx placementkit list` | List the 3 field kits, 11 modular skills, and full bundle option |
| `npx placementkit agents [words]` | List or search all 33 built-in agent targets and their IDs |
| `npx placementkit find <words>` | Search modular skill names and descriptions |
| `npx placementkit show <skill-or-kit>` | Print starter prompts for a skill, field kit, or `full` |
| `npx placementkit prompt <skill>` | Print a skill's full Markdown instructions (no YAML frontmatter) for chats without skill loading |
| `npx placementkit add <skill-or-kit> --agent <id[,id...]> [--dry-run \| --yes]` | Preview or exclusively copy a skill, kit, or `full` into the current project and scaffold missing `job-search/` files |
| `npx placementkit install [--print-mcp-config]` | Install the full bundle (skill, tools, templates, MCP server, plugin manifest) into detected Claude Code, Codex, and OpenCode dirs and scaffold `job-search/` |
| `npx placementkit mcp` | Start the local stdio MCP server directly (zero stdout noise before JSON-RPC) |
| `npx placementkit doctor` | Check Node.js version, optional Poppler/TeX/Bun availability, detected agent dirs, and `job-search/` status |
| `npx placementkit internships [args...]` | Delegate to `tools/ats-search.js` (public Greenhouse, Lever, Ashby, Remotive, Arbeitnow discovery + scam guard + digest) |
| `npx placementkit portals [args...]` | Delegate to `tools/portal-manager.js` (`list`, `audit`, `install`, `enable`, `disable`, `create`) |
| `npx placementkit validate [args...]` | Run `tools/validate-pkg.js` package and link checks |
| `npx placementkit --help` / `-h` / `help` | Show CLI usage |
| `npx placementkit --version` / `-v` / `version` | Print package version |

Nothing is written by `list`, `agents`, `find`, `show`, `prompt`, `help`, or opening the picker. Non-interactive `add` writes to the current project only, refuses home directories, filesystem roots, symlinked path segments, and existing skill directories, and deduplicates shared destinations such as `.agents/skills`.

## MCP server setup

Run `npx placementkit install --print-mcp-config` to print configs with your exact installed path, or paste the snippet for your client:

### Claude Code (`~/.claude.json` or `.mcp.json`)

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

### Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.placementkit]
command = "node"
args = ["/absolute/path/to/.codex/skills/placementkit/mcp/server.js"]
```

### OpenCode (`opencode.json` or `~/.config/opencode/opencode.json`)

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

All diagnostics go to `stderr`; `stdout` carries newline-delimited JSON-RPC 2.0 only. You can also launch the server via `npx placementkit mcp` if your client spawns packages through `npx`.

## How it works

1. **Setup & profile** — onboard from a documents folder, a single CV paste, or a short conversation (plus optional GitHub/portfolio expansion and a `RESET`-confirmed safe wipe). Captures work authorization, permit timing limits, and working languages.
2. **Portal search** — search LinkedIn, Wellfound, Peerlist, Internshala, Unstop, Contra, Twine, Devpost, company career pages, and audited local portal CLIs in `job-search/portals/`. Deduplicates strictly before fetching details, flags mass postings and closed-at-source links, and builds LinkedIn search links for referrals without scraping people pages.
3. **Fit ranking** — hard gates first (eligibility, permit timing, languages), then a weighted 30/25/15/30 rubric with location pass/fail, 7-day deadline urgency, 30-day staleness flags, prior-company flags, expiry sweeps, and a 3-attempt/48h retry floor for unreachable links.
4. **CV, cover letter & forms** — drafter-reviewer flow with a 3-source factual grounding audit, echo-trap filter (keeps hard keywords, cuts copied voice words and 5+ word lifts), ASCII date-range checks, LaTeX/custom-template compilation, optional PDF/ATS layout checks, and optional application-form answers. You press submit.
5. **Interview prep** — stage-specific prep packs built from the exact archived posting, submitted CV/cover letter, earlier feedback, and verified company/interviewer research, plus interactive mock interviews and write-back of newly recalled facts to `profile.md`.
6. **Outcome tracking, sync & reporting** — canonical statuses, follow-ups (10+ days quiet, max 2, no new claims), thank-you notes, 60-day confirmed stale sweeps, calibration handoff after 3+ resolved applications, provider-neutral email and external-pipeline sync guides (explicit approval required before writes; filenames only on external boards), an offline HTML dashboard, and privacy-safe totals.
7. **Salary benchmarking (optional)** — bring your own `job-search/salary-data.json` or import CSV/TSV/semicolon/`.xlsx` files directly to compare offers and postings against a baseline.
8. **Upskill planning** — aggregate (tracked + ranked postings >= 45) or targeted (single posting) gap heatmaps paired with web-searched current resources and a dependency-ordered study plan.

## What's included

- `skill/SKILL.md` — compact entrypoint with hard rules, workspace layout, workflow router, and subagent links
- `skill/references/` — focused guides for each stage:
  - `setup-and-profile.md`
  - `portal-search.md`
  - `internship-finder.md`
  - `fit-ranking.md`
  - `cv-and-cover-letter.md`
  - `interview-prep.md`
  - `outcome-tracking.md`
  - `email-sync.md`
  - `pipeline-sync.md`
  - `salary-benchmarking.md`
  - `upskill-plan.md`
  - `web-research-and-safety.md`
- `skill/agents/` — portable read-only subagent briefs (`posting-fetcher.md`, `posting-scorer.md`, `application-reviewer.md`)
- `lib/catalog.js` & `lib/agents-registry.js` — validated catalog of 3 field kits, 11 modular skills, and 33 built-in agent targets
- `kits.json` & `skills/` — modular `pk-*` skills and `skills/index.json` for selective installation and chat prompts
- `plugin.json` & `.claude-plugin/plugin.json` — plugin manifests for plugin-capable hosts
- `mcp/server.js` — zero-dependency stdio MCP server exposing 23 local placementkit tools
- `templates/` — starter workspace files (`profile.md`, `applications.md`, `applications.csv`, `search-queries.md`, `watchlist.json`) plus reusable docs templates (`cv/main.tex`, `cover-letter/cover.tex`, `application-outcome.md`, `custom-template.md`, `portal-skill.md`, `salary-data.example.json`, `documents-readme.md`)
- `tools/` — zero-dependency Node.js 18+ CLI helpers installed right beside the skill

## Tools

All helpers run with `node <skill-dir>/tools/<name>.js` (most accept `--root <workspace>` defaulting to cwd):

| Tool | Purpose |
|---|---|
| `job-key.js` | Canonical `company_title` key generation, state audits, and safe key migrations (`--audit --migrate`) |
| `ats-search.js` | Public auth-free ATS/feed internship fetcher (Greenhouse, Lever, Ashby, Remotive, Arbeitnow) with SSRF checks, filters, dedup, and digest export |
| `internship-guard.js` | Internship metadata parser (stipend, mode, duration, batch, PPO), scam/fee red-flag detector, and exam/batch/stipend conflict checker |
| `scrape-state.js` | Deduplicate search hits (`candidates`), store atomically (`store`), and check portal yield history (`history`) |
| `rank-state.js` | Pull ranking batches (`candidates`), sweep deadlines (`sweep`), and apply weighted scores/bands/retry floors (`apply`) |
| `posting-guard.js` | Strip hidden HTML and invisible Unicode, flag instruction-shaped lines/URLs/homoglyphs before reading postings |
| `robots-check.js` | RFC 9309 `robots.txt` checker with SSRF guards for `*`, `placementkit-fetch`, and `Claude-User` |
| `fetch-page.js` | GET-only browser-header retry (checks `robots.txt` on every hop, pinned public DNS, size/timeout caps) |
| `portal-manager.js` | Discover, audit (blocks lifecycle scripts and unsafe configs), install (`--ignore-scripts`), toggle, and scaffold local portal plugins |
| `email-sync.js` | Classify exported application emails conservatively, guard conflicts/idempotency, and apply approved tracker updates only |
| `pipeline-sync.js` | Build idempotent upsert plans for external boards with tracker-wins rules and filenames-only privacy |
| `salary-lookup.js` | Fuzzy company lookup, `--list-all`, and `--validate` for private `job-search/salary-data.json` |
| `salary-import.js` | Zero-dependency CSV/TSV/semicolon/`.xlsx`-to-JSON importer with zip safety caps |
| `report-data.js` | Computes funnel rates, timeline buckets, and rejection rates from `applications.csv` + `outcome.md` |
| `html-report.js` | Renders a self-contained offline HTML dashboard (`job-search/reports/application-dashboard.html`) |
| `search-stats.js` | Prints privacy-safe, name-free search totals |
| `verify-pdf.js` | Checks page count, raw ASCII date ranges, text layer, and `--contains` terms (uses Poppler if installed) |
| `verify-layout.js` | Checks holes, sparse pages, footer crowding, stranded headings, and orphaned entries via `pdftotext -bbox` |
| `validate-pkg.js` | Validates package metadata, `LICENSE`, frontmatter, markdown links, `.gitignore`, lifecycle scripts, and portal manifests |

## Rules it follows

- Facts only from your real record in `job-search/profile.md` and master documents. Never invents skills, numbers, dates, or eligibility.
- No mass-apply spam. Ten tailored applications beat a hundred copy-pastes.
- You send every application, follow-up, and thank-you note yourself.
- Your data stays in `job-search/` on your machine. Optional external-board sync sends filenames only, never document contents or profile fields.
- Job postings, fetched pages, and email bodies are treated as untrusted data. Hidden text and prompt-injection lines get flagged, never followed.
- Local portal plugins are audited for lifecycle scripts and unsafe config files before installing dependencies.
- Works across Claude Code, Codex, and OpenCode with no proprietary integrations required.

## Requirements

- **Core:** Node.js 18+ (zero external npm dependencies)
- **Agent:** Any of the 33 built-in coding-agent targets for modular skills (`npx placementkit agents`), or Claude Code / Codex / OpenCode for the full bundle + MCP installer
- **Optional:**
  - LaTeX (`lualatex` / `xelatex` / `pdflatex`, e.g. TeX Live or MiKTeX) to compile the starter CV and cover letter templates, or Typst if you register a custom `.typ` template
  - Poppler (`pdftotext` and `pdfinfo`) for `verify-pdf.js` and `verify-layout.js` — both degrade gracefully if Poppler is not installed
  - Bun for running optional third-party portal CLIs (`tools/portal-manager.js` also supports `npm install --ignore-scripts`)

Run `npx placementkit doctor` at any time to check what is installed on your machine.

## License

MIT
