# Portal Plugin Contract

Template and rules for authoring a local job-portal plugin under `job-search/portals/<name>/`. Plugins stay inside your private `job-search/` workspace and work with `tools/portal-manager.js` plus the workflow in `skill/references/portal-search.md`.

## Naming and directory layout

Portal directory names must be strict kebab-case ending in `-search` (`^[a-z0-9][a-z0-9-]*-search$`), with no spaces, underscores, uppercase letters, or path separators.

```text
job-search/portals/<name>/
├── SKILL.md              # Frontmatter (name, version, enabled, description) + usage guide
├── url-reference.md      # Endpoints, parameters, field anchors, robots/terms notes
├── cli/
│   ├── package.json      # Zero lifecycle scripts, zero runtime deps by default
│   └── src/
│       └── cli.js        # Executable Node.js 18+ / Bun-compatible CommonJS CLI
└── tests/
    └── smoke.test.js     # Network-free unit and CLI contract tests using fixtures
```

## `SKILL.md` template

```markdown
---
name: acme-search
version: 1.0.0
enabled: true
description: Search job listings on jobs.example.com for global roles. Use when looking for postings or internships on jobs.example.com.
---

# acme-search

Local portal CLI plugin for jobs.example.com.

## Commands

node job-search/portals/acme-search/cli/src/cli.js search -q "<keyword>" [--location "<city>"] [--jobage <days>] [--page <n>] [--limit <n>] [--format json|table|plain]
node job-search/portals/acme-search/cli/src/cli.js detail <id|url> [--format json|table|plain]

Query syntax: document whether double quotes, single quotes, and OR narrow portal-reported totals.
```

Notes:
- Missing `enabled` defaults to `true`. `tools/portal-manager.js enable|disable` updates only that frontmatter key.
- If `robots.txt` or portal terms restrict automated access, disclose it prominently with a personal-use-only warning and keep query volume low.
- Stop if listings require login; this pattern covers public pages only.

## CLI contract

- **Commands:** `search` and `detail <id|url>`, plus `--help` / `-h`.
- **Search flags:** `--query`/`-q`, optional `--location`/`-l`, optional `--jobage <days>`, `--page <n>` (1-indexed), `--limit <n>` (client-side cap), `--format json|table|plain` (default `json`).
- **JSON output:** `{ "meta": { "count": ..., "page": ... }, "results": [...] }`, where every item includes `id`, `title`, `company`, `location`, `date`, and `url` (`null` when missing, never omitted).
- **Error output:** write `{ "error": "...", "code": "..." }` to stderr and exit `1`. Never write error text to stdout.
- **Honest User-Agent:** identify the tool as `Mozilla/5.0 (compatible; <name>-cli/1.0)` rather than impersonating a browser.
- **Resilience:** exponential backoff with jitter on HTTP `429` and `5xx`; return `null` or empty output on `404`.
- **Output hygiene:** pass HTML through `visibleHtml` (drop comments, `<script>`, `<style>`, `<noscript>`, `<template>`, `hidden`, `aria-hidden="true"`, `display:none`, `visibility:hidden`) and pass every emitted field through `stripInvisible` (drop zero-width, bidi-override, control, variation-selector, and Unicode tag characters).
- **Zero runtime dependencies by default:** rely on Node.js 18+ / Bun built-ins (`fetch`, regex/chunked parsing). Document why if a dependency is genuinely needed.
- **Credentials in environment only:** read API tokens from `<SERVICE>_API_TOKEN`, never hardcode them, never pass them as CLI flags, and exit `1` with code `MISSING_CREDENTIALS` if unset.

## Supply-chain audit rules

`tools/portal-manager.js audit` and `install` enforce these checks before running any package manager command:

- **Blocked lifecycle scripts:** `preinstall`, `install`, `postinstall`, `preprepare`, `prepare`, `postprepare`, `prepublish`, `prepublishOnly`, `prepack`, `postpack`.
- **Blocked manifest keys:** `trustedDependencies`, `workspaces`.
- **Blocked install config files anywhere inside the portal directory (outside `node_modules`):** `bunfig.toml`, `.npmrc`, `.yarnrc`, `.yarnrc.yml`.
- **Blocked symlinks:** symlinks escaping the portal directory or symlinked `cli/package.json`.
- **Warnings:** non-empty `dependencies` or `optionalDependencies` are reported for human review.
- **Safe installs:** `install` always passes `--ignore-scripts` and uses `bun` (or `npm` when `--npm` is set, or when no `bun` binary is present / `package-lock.json` is preferred).

## Managing portals

```bash
node tools/portal-manager.js create --name acme-search --url https://jobs.example.com --market global
node tools/portal-manager.js list
node tools/portal-manager.js audit
node tools/portal-manager.js install --dry-run
node tools/portal-manager.js install
node tools/portal-manager.js disable --name acme-search
node tools/portal-manager.js enable --name acme-search
```

## Verification before use

1. Record real search/detail endpoints, parameters, and HTML/JSON anchors in `url-reference.md`.
2. Wire parsing inside `cli/src/cli.js` and keep `tests/smoke.test.js` strictly network-free using local fixtures.
3. Run `node tools/portal-manager.js audit --name <name>` and `node --test job-search/portals/<name>/tests/smoke.test.js`.
4. Manually run one bounded live `search` (`--limit 5`) and one `detail` check before enabling regular sweeps.
