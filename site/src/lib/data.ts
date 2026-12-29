export interface AgentEntry {
  id: string;
  name: string;
  projectSkillsDir: string;
  globalSkillsDir: string | null;
}

export interface KitEntry {
  name: string;
  task: string;
  skills: string[];
}

export interface SkillEntry {
  name: string;
  description: string;
  prompt: string;
  kit: string;
}

export interface ToolEntry {
  name: string;
  summary: string;
}

export interface McpToolEntry {
  name: string;
  description: string;
}

export const PLACEMENTKIT_DATA = {
  "version": "1.0.1",
  "quickPicks": [
    "claude-code",
    "codex",
    "cursor",
    "opencode",
    "antigravity",
    "gemini-cli",
    "github-copilot",
    "windsurf",
    "kiro-cli"
  ],
  "aliases": {
    "claude": "claude-code",
    "copilot": "github-copilot",
    "gemini": "gemini-cli",
    "kiro": "kiro-cli",
    "qwen": "qwen-code",
    "kilocode": "kilo",
    "roocode": "roo",
    "agents": "universal"
  },
  "agents": [
    {
      "id": "claude-code",
      "name": "Claude Code",
      "projectSkillsDir": ".claude/skills",
      "globalSkillsDir": "~/.claude/skills"
    },
    {
      "id": "codex",
      "name": "Codex",
      "projectSkillsDir": ".codex/skills",
      "globalSkillsDir": "~/.codex/skills"
    },
    {
      "id": "cursor",
      "name": "Cursor",
      "projectSkillsDir": ".cursor/skills",
      "globalSkillsDir": "~/.cursor/skills"
    },
    {
      "id": "opencode",
      "name": "OpenCode",
      "projectSkillsDir": ".opencode/skills",
      "globalSkillsDir": "~/.config/opencode/skills"
    },
    {
      "id": "antigravity",
      "name": "Antigravity",
      "projectSkillsDir": ".agent/skills",
      "globalSkillsDir": "~/.gemini/antigravity/skills"
    },
    {
      "id": "gemini-cli",
      "name": "Gemini CLI",
      "projectSkillsDir": ".gemini/skills",
      "globalSkillsDir": "~/.gemini/skills"
    },
    {
      "id": "github-copilot",
      "name": "GitHub Copilot",
      "projectSkillsDir": ".github/skills",
      "globalSkillsDir": "~/.copilot/skills"
    },
    {
      "id": "windsurf",
      "name": "Windsurf",
      "projectSkillsDir": ".windsurf/skills",
      "globalSkillsDir": "~/.codeium/windsurf/skills"
    },
    {
      "id": "kiro-cli",
      "name": "Kiro CLI",
      "projectSkillsDir": ".kiro/skills",
      "globalSkillsDir": "~/.kiro/skills"
    },
    {
      "id": "adal",
      "name": "AdaL",
      "projectSkillsDir": ".adal/skills",
      "globalSkillsDir": "~/.adal/skills"
    },
    {
      "id": "aider-desk",
      "name": "AiderDesk",
      "projectSkillsDir": ".aider-desk/skills",
      "globalSkillsDir": "~/.aider-desk/skills"
    },
    {
      "id": "amp",
      "name": "Amp",
      "projectSkillsDir": ".agents/skills",
      "globalSkillsDir": "~/.config/agents/skills"
    },
    {
      "id": "augment",
      "name": "Augment",
      "projectSkillsDir": ".augment/skills",
      "globalSkillsDir": "~/.augment/skills"
    },
    {
      "id": "cline",
      "name": "Cline",
      "projectSkillsDir": ".cline/skills",
      "globalSkillsDir": "~/.cline/skills"
    },
    {
      "id": "codebuddy",
      "name": "CodeBuddy",
      "projectSkillsDir": ".codebuddy/skills",
      "globalSkillsDir": "~/.codebuddy/skills"
    },
    {
      "id": "continue",
      "name": "Continue",
      "projectSkillsDir": ".continue/skills",
      "globalSkillsDir": "~/.continue/skills"
    },
    {
      "id": "devin",
      "name": "Devin",
      "projectSkillsDir": ".devin/skills",
      "globalSkillsDir": null
    },
    {
      "id": "droid",
      "name": "Droid",
      "projectSkillsDir": ".factory/skills",
      "globalSkillsDir": "~/.factory/skills"
    },
    {
      "id": "goose",
      "name": "Goose",
      "projectSkillsDir": ".goose/skills",
      "globalSkillsDir": "~/.config/goose/skills"
    },
    {
      "id": "junie",
      "name": "Junie",
      "projectSkillsDir": ".junie/skills",
      "globalSkillsDir": "~/.junie/skills"
    },
    {
      "id": "kilo",
      "name": "Kilo Code",
      "projectSkillsDir": ".kilocode/skills",
      "globalSkillsDir": "~/.kilocode/skills"
    },
    {
      "id": "kimi-code-cli",
      "name": "Kimi Code CLI",
      "projectSkillsDir": ".kimi/skills",
      "globalSkillsDir": "~/.kimi/skills"
    },
    {
      "id": "mistral-vibe",
      "name": "Mistral Vibe",
      "projectSkillsDir": ".vibe/skills",
      "globalSkillsDir": "~/.vibe/skills"
    },
    {
      "id": "openhands",
      "name": "OpenHands",
      "projectSkillsDir": ".openhands/skills",
      "globalSkillsDir": "~/.openhands/skills"
    },
    {
      "id": "pi",
      "name": "Pi",
      "projectSkillsDir": ".pi/skills",
      "globalSkillsDir": "~/.pi/agent/skills"
    },
    {
      "id": "qoder",
      "name": "Qoder",
      "projectSkillsDir": ".qoder/skills",
      "globalSkillsDir": "~/.qoder/skills"
    },
    {
      "id": "qwen-code",
      "name": "Qwen Code",
      "projectSkillsDir": ".qwen/skills",
      "globalSkillsDir": "~/.qwen/skills"
    },
    {
      "id": "replit",
      "name": "Replit",
      "projectSkillsDir": ".replit/skills",
      "globalSkillsDir": null
    },
    {
      "id": "roo",
      "name": "Roo Code",
      "projectSkillsDir": ".roo/skills",
      "globalSkillsDir": "~/.roo/skills"
    },
    {
      "id": "trae",
      "name": "Trae",
      "projectSkillsDir": ".trae/skills",
      "globalSkillsDir": "~/.trae/skills"
    },
    {
      "id": "universal",
      "name": "Universal",
      "projectSkillsDir": ".agents/skills",
      "globalSkillsDir": "~/.agents/skills"
    },
    {
      "id": "warp",
      "name": "Warp",
      "projectSkillsDir": ".warp/skills",
      "globalSkillsDir": "~/.warp/skills"
    },
    {
      "id": "zed",
      "name": "Zed",
      "projectSkillsDir": ".zed/skills",
      "globalSkillsDir": "~/.zed/skills"
    }
  ],
  "kits": [
    {
      "name": "discover",
      "task": "Find, check, and rank roles that fit your real record.",
      "skills": [
        "pk-setup",
        "pk-scrape",
        "pk-internships",
        "pk-rank",
        "pk-safety"
      ]
    },
    {
      "name": "apply",
      "task": "Tailor CVs, cover letters, and pay benchmarks honestly.",
      "skills": [
        "pk-apply",
        "pk-salary"
      ]
    },
    {
      "name": "track",
      "task": "Prep interviews, track outcomes, sync state, and close skill gaps.",
      "skills": [
        "pk-interview",
        "pk-outcome",
        "pk-upskill",
        "pk-sync"
      ]
    }
  ],
  "skills": [
    {
      "name": "pk-apply",
      "description": "Tailor a CV, resume, cover letter, and application form answers for one guarded job posting using grounded facts from job-search/profile.md and a drafter-reviewer audit. Use when applying to a role, drafting tailored documents, or verifying compiled PDF page limits and layout.",
      "prompt": "Use pk-apply. Tailor my CV and cover letter for the attached guarded backend intern posting, run a grounding audit against profile.md, and stop with review-ready drafts.",
      "kit": "apply"
    },
    {
      "name": "pk-internships",
      "description": "Discover student internships, co-ops, and apprenticeships from public auth-free ATS boards (Greenhouse, Lever, Ashby) and feeds (Remotive, Arbeitnow), screen postings for fees/scams and exam-window or batch conflicts, deduplicate against seen-jobs.json, and export a digest. Use when hunting internships, managing job-search/watchlist.json, or vetting suspicious internship offers.",
      "prompt": "Use pk-internships. Scan my enabled Greenhouse and Lever watchlist boards for paid remote 2027-batch internships posted in the last 14 days, flag any red flags or exam-window conflicts, save the digest, and store clean new roles.",
      "kit": "discover"
    },
    {
      "name": "pk-interview",
      "description": "Prepare stage-specific interview packs, STAR story banks, technical drills, company notes, and interactive mock interviews grounded in an archived application. Use when an interview, assessment, or recruiter screen is scheduled.",
      "prompt": "Use pk-interview. Build a technical and behavioral prep pack for my 45-minute hiring-manager interview at Acme from the archived application folder, then run a mock round one question at a time.",
      "kit": "track"
    },
    {
      "name": "pk-outcome",
      "description": "Track application status updates, draft follow-ups and thank-you notes, sweep stale applications, build offline HTML dashboards, and report privacy-safe search totals. Use when logging outcomes, reviewing funnel metrics, or checking who needs a follow-up.",
      "prompt": "Use pk-outcome. Mark my Acme backend intern row as interview stage completed, draft a thank-you note, flag applications quiet for 10+ days, and regenerate the HTML dashboard.",
      "kit": "track"
    },
    {
      "name": "pk-rank",
      "description": "Triage and score scraped job postings with eligibility, permit timing, and language hard gates plus a weighted five-dimension rubric. Use when shortlisting internships or jobs, sweeping expired deadlines, or deciding which roles deserve a tailored application.",
      "prompt": "Use pk-rank. Pull the next 10 unranked postings from seen-jobs.json, run eligibility and language gates on each guarded body, sweep expired deadlines, and shortlist my top matches.",
      "kit": "discover"
    },
    {
      "name": "pk-safety",
      "description": "Guard job postings and fetched web pages against hidden prompt injection, invisible Unicode characters, homoglyphs, robots.txt restrictions, SSRF, and 403 WAF blocks. Use before evaluating untrusted postings or when a careers URL fails to fetch.",
      "prompt": "Use pk-safety. Check robots.txt for this careers URL, fetch it safely to a temp file, run posting-guard.js, and tell me if it is clean enough to score.",
      "kit": "discover"
    },
    {
      "name": "pk-salary",
      "description": "Look up, validate, and import bring-your-own compensation and salary benchmark datasets from CSV, TSV, or .xlsx files into job-search/salary-data.json. Use when checking pay ranges before applying or negotiating, or converting spreadsheet salary surveys.",
      "prompt": "Use pk-salary. Import my survey.xlsx salary file into job-search/salary-data.json, validate the schema, and look up compensation benchmarks for Acme GmbH in Berlin.",
      "kit": "apply"
    },
    {
      "name": "pk-scrape",
      "description": "Search job boards and local portal CLIs, deduplicate postings with canonical job keys, and store only brand-new roles in job-search/seen-jobs.json. Use when discovering new internships or new-grad openings, checking portal health, or managing local portal plugins.",
      "prompt": "Use pk-scrape. Run my saved backend internship queries across enabled portals, deduplicate against seen-jobs.json, and show only newly discovered openings.",
      "kit": "discover"
    },
    {
      "name": "pk-setup",
      "description": "Build, expand, or safely reset a student or new-grad job search profile under job-search/profile.md and search-queries.md using documents, a CV paste, or a short interview. Use when starting a job search, updating skills or work authorization, or adding target roles.",
      "prompt": "Use pk-setup. Build my job-search/profile.md and search-queries.md from the CV I pasted below, targeting Summer 2027 backend internships in Berlin and remote EU roles.",
      "kit": "discover"
    },
    {
      "name": "pk-sync",
      "description": "Reconcile application emails safely with explicit batch approval and compute idempotent upsert plans to sync tracker state to an external board using filenames only. Use when updating statuses from inbox exports or mirroring pipeline progress externally.",
      "prompt": "Use pk-sync. Run email-sync.js propose on my exported messages.json, show me every conflict and offer update for approval before applying anything, then print a filenames-only pipeline sync plan.",
      "kit": "track"
    },
    {
      "name": "pk-upskill",
      "description": "Analyze skill gaps across ranked and tracked roles or against a single guarded job posting, then produce a prioritized heatmap and dependency-ordered study plan. Use when deciding what to learn next, closing recurring gaps, or saving a timestamped upskill report.",
      "prompt": "Use pk-upskill. Run an aggregate skill-gap analysis across my ranked backend internships, skip unrated rows cleanly, and save a 4-week study plan under job-search/upskill/.",
      "kit": "track"
    }
  ],
  "tools": [
    {
      "name": "ats-search.js",
      "summary": "Fetch public auth-free ATS boards and feeds (Greenhouse, Lever, Ashby, Remotive, Arbeitnow) with SSRF checks, filters, dedup, and digest export."
    },
    {
      "name": "email-sync.js",
      "summary": "Classify exported application emails conservatively and apply approved tracker updates only."
    },
    {
      "name": "fetch-page.js",
      "summary": "GET-only browser-header retry with robots checks, pinned public DNS, and byte/timeout caps."
    },
    {
      "name": "html-report.js",
      "summary": "Render a self-contained offline HTML application dashboard."
    },
    {
      "name": "internship-guard.js",
      "summary": "Parse stipend, mode, duration, batch, and PPO; flag fee/scam red flags and exam/batch/stipend conflicts."
    },
    {
      "name": "job-key.js",
      "summary": "Generate canonical company_title keys, audit state drift, and migrate legacy keys safely."
    },
    {
      "name": "pipeline-sync.js",
      "summary": "Build idempotent external-board upsert plans with tracker-wins rules and filenames-only privacy."
    },
    {
      "name": "portal-manager.js",
      "summary": "Discover, audit, install (--ignore-scripts), toggle, and scaffold local portal plugins."
    },
    {
      "name": "posting-guard.js",
      "summary": "Strip hidden HTML and invisible Unicode; flag instruction-shaped lines, hidden URLs, and homoglyphs."
    },
    {
      "name": "rank-state.js",
      "summary": "Pull ranking batches, sweep passed deadlines, and apply weighted scores and retry floors."
    },
    {
      "name": "report-data.js",
      "summary": "Compute funnel rates, timeline buckets, and rejection rates from applications.csv and outcome.md."
    },
    {
      "name": "robots-check.js",
      "summary": "Check RFC 9309 robots.txt rules with DNS/IP SSRF validation before every redirect hop."
    },
    {
      "name": "salary-import.js",
      "summary": "Zero-dependency CSV, TSV, semicolon, and .xlsx importer with zip safety caps."
    },
    {
      "name": "salary-lookup.js",
      "summary": "Fuzzy company lookup, --list-all, and --validate for private salary-data.json."
    },
    {
      "name": "scrape-state.js",
      "summary": "Deduplicate search hits, store new postings atomically in seen-jobs.json, and check portal yield history."
    },
    {
      "name": "search-stats.js",
      "summary": "Print privacy-safe, name-free search totals."
    },
    {
      "name": "validate-pkg.js",
      "summary": "Validate package metadata, LICENSE, frontmatter, links, .gitignore, lifecycle scripts, and portal manifests."
    },
    {
      "name": "verify-layout.js",
      "summary": "Inspect PDFs for holes, crowding, stranded headings, and orphans via pdftotext -bbox."
    },
    {
      "name": "verify-pdf.js",
      "summary": "Verify PDF page count, extracted text length, required snippets, and ASCII hyphen date ranges."
    }
  ],
  "mcpTools": [
    {
      "name": "placementkit_job_key",
      "description": "Generate a canonical placementkit job key from company, title, and optional URL."
    },
    {
      "name": "placementkit_posting_guard",
      "description": "Sanitize untrusted posting HTML or text and detect hidden blocks, invisible characters, or instruction-like lines."
    },
    {
      "name": "placementkit_robots_check",
      "description": "Check RFC 9309 robots.txt rules and SSRF safety before fetching a posting URL."
    },
    {
      "name": "placementkit_fetch_page",
      "description": "Fetch an HTTP(S) page while enforcing robots.txt and SSRF protections, returning extracted plain text without writing arbitrary files."
    },
    {
      "name": "placementkit_scrape_candidates",
      "description": "Deduplicate scraped jobs against job-search/seen-jobs.json and applications.csv without mutating state."
    },
    {
      "name": "placementkit_scrape_store",
      "description": "Validate and store new scraped jobs into job-search/seen-jobs.json."
    },
    {
      "name": "placementkit_scrape_history",
      "description": "Count prior entries in job-search/seen-jobs.json for a given portal name and domain."
    },
    {
      "name": "placementkit_rank_candidates",
      "description": "List unranked or retry-eligible postings from job-search/seen-jobs.json excluding applied roles."
    },
    {
      "name": "placementkit_rank_sweep",
      "description": "Check ranked postings for passed or urgent deadlines and optionally mark expired entries."
    },
    {
      "name": "placementkit_rank_apply",
      "description": "Apply structured fit-ranking results to job-search/seen-jobs.json with optional dry run."
    },
    {
      "name": "placementkit_salary_lookup",
      "description": "Look up fuzzy-matched company compensation benchmarks from job-search/salary-data.json."
    },
    {
      "name": "placementkit_salary_validate",
      "description": "Validate the schema and numeric fields of job-search/salary-data.json."
    },
    {
      "name": "placementkit_report_generate",
      "description": "Generate the self-contained HTML application dashboard; output path must end in .html and cannot resolve via symlink to another extension."
    },
    {
      "name": "placementkit_search_stats",
      "description": "Return privacy-safe aggregate job-search counts without company names, roles, URLs, or file paths."
    },
    {
      "name": "placementkit_verify_pdf",
      "description": "Verify PDF page count, extracted text length, required snippets, and ASCII hyphen date ranges using Poppler."
    },
    {
      "name": "placementkit_verify_layout",
      "description": "Inspect a PDF for whitespace gaps, orphan headings, sparse trailing pages, and crowded footers via pdftotext -bbox."
    },
    {
      "name": "placementkit_portal_list",
      "description": "Discover local portal plugins configured under job-search/portals/."
    },
    {
      "name": "placementkit_portal_audit",
      "description": "Audit a portal plugin directory for unsafe lifecycle scripts or disallowed config files."
    },
    {
      "name": "placementkit_email_status",
      "description": "Return email-sync state metadata without modifying the tracker."
    },
    {
      "name": "placementkit_email_propose",
      "description": "Classify email message objects into read-only tracker update proposals for user review."
    },
    {
      "name": "placementkit_pipeline_plan",
      "description": "Compute an idempotent, filenames-only pipeline sync plan from seen-jobs.json and applications.csv."
    },
    {
      "name": "placementkit_internship_guard",
      "description": "Parse internship fields, flag student scam/fee red flags, and check profile conflicts."
    },
    {
      "name": "placementkit_internship_discover",
      "description": "Discover internships from public Greenhouse/Lever/Ashby boards or Remotive/Arbeitnow feeds with scam checks and dedup."
    }
  ]
} as const;
