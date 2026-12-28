# placementkit

Your AI agent, running your internship and job search.

placementkit is a skill, plugin, local Node.js toolkit, and stdio MCP server for AI coding agents. Install it once, build your profile, and your agent runs the repetitive parts of applying: searching boards, deduplicating and ranking postings, tailoring your CV and cover letter, prepping interviews, tracking outcomes, syncing status updates safely, benchmarking pay, and mapping skill gaps.

Built for students and new grads. Exam weeks, permit hour caps, stipend filters, remote-only searches, hackathon wins, and 1-page or 2-page CVs — it gets it.

## Quick start

```bash
npx placementkit
```

That installs the skill (including references and subagent briefs), CLI tools, starter templates, MCP server, and plugin manifest into Claude Code, Codex, or OpenCode (whichever you have) and scaffolds `job-search/` in your current folder without overwriting existing files:

```
job-search/
  profile.md                    <- your record: stack, proof, auth, languages, targets
  search-queries.md             <- plain-term CLI queries + site: fallback queries
  applications.csv              <- canonical 14-column tracker (read by tools)
  applications.md               <- quick markdown summary table
  seen-jobs.json                <- deduplicated scrape & rank history (created on search)
  email-sync-state.json         <- optional email sync checkpoint (processed IDs only)
  pipeline-sync-state.json      <- optional external tracker sync checkpoint
  salary-data.json              <- optional private compensation benchmarks (BYO)
  portals/                      <- optional user-added local portal CLIs
  company-research/             <- 30-day cached company research notes
  reports/                      <- offline HTML application dashboards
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

Talk to your agent to start or jump straight into any stage:

> Set up my profile from `job-search/documents/`

> Find remote full-stack internships posted in the last 14 days

> Rank my scraped jobs and show the shortlist

> Apply to this posting: <link>

> Prep me for tomorrow's technical interview at Acme

> Draft follow-ups for applications quiet for 10+ days

> Build my upskill plan from my tracked jobs

## CLI commands

| Command | Purpose |
|---|---|
| `npx placementkit` / `install` | Install skill, tools, templates, MCP server, and plugin manifest into detected agent dirs and scaffold `job-search/` |
| `npx placementkit install --print-mcp-config` | Run install, then print ready-to-paste MCP configs for Claude Code, Codex, and OpenCode |
| `npx placementkit mcp` | Start the local stdio MCP server directly (zero stdout noise before JSON-RPC) |
| `npx placementkit doctor` | Check Node.js version, optional Poppler/TeX/Bun availability, detected agent dirs, and `job-search/` status |
| `npx placementkit portals [args...]` | Delegate to `tools/portal-manager.js` (`list`, `audit`, `install`, `enable`, `disable`, `create`) |
| `npx placementkit validate [args...]` | Run `tools/validate-pkg.js` package and link checks |
| `npx placementkit --help` / `-h` | Show CLI usage |
| `npx placementkit --version` / `-v` | Print package version |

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
- `mcp/server.js` — zero-dependency stdio MCP server exposing placementkit's local tools
- `.claude-plugin/plugin.json` — plugin manifest for plugin-capable hosts
- `templates/` — starter workspace files (`profile.md`, `applications.md`, `applications.csv`, `search-queries.md`) plus reusable docs templates (`cv/main.tex`, `cover-letter/cover.tex`, `application-outcome.md`, `custom-template.md`, `portal-skill.md`, `salary-data.example.json`, `documents-readme.md`)
- `tools/` — zero-dependency Node.js 18+ CLI helpers installed right beside the skill

## Tools

All helpers run with `node <skill-dir>/tools/<name>.js` (most accept `--root <workspace>` defaulting to cwd):

| Tool | Purpose |
|---|---|
| `job-key.js` | Canonical `company_title` key generation, state audits, and safe key migrations (`--audit --migrate`) |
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
- **Agent:** One of Claude Code, Codex, or OpenCode
- **Optional:**
  - LaTeX (`lualatex` / `xelatex` / `pdflatex`, e.g. TeX Live or MiKTeX) to compile the starter CV and cover letter templates, or Typst if you register a custom `.typ` template
  - Poppler (`pdftotext` and `pdfinfo`) for `verify-pdf.js` and `verify-layout.js` — both degrade gracefully if Poppler is not installed
  - Bun for running optional third-party portal CLIs (`tools/portal-manager.js` also supports `npm install --ignore-scripts`)

Run `npx placementkit doctor` at any time to check what is installed on your machine.

## License

MIT
