#!/usr/bin/env node
/**
 * [INPUT]: depends on node:child_process, node:fs, node:os, node:path, ./lib/fs-utils (stripBom, writeFileAtomic, workspacePaths, isInsideDir, isSymlink)
 * [OUTPUT]: exports listPortals, auditPortal, installPortals, togglePortal, scaffoldPortal, validatePortalName, main and CLI (list|audit|install|enable|disable|create)
 * [POS]: local portal plugin manager for job-search/portals/<name>/; enforces supply-chain audits before install and scaffolds zero-dep Node/Bun CLIs
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { stripBom, writeFileAtomic, workspacePaths, isInsideDir, isSymlink } = require("./lib/fs-utils");

const PORTAL_NAME_RE = /^[a-z0-9][a-z0-9-]*-search$/;
const FORBIDDEN_SCRIPTS = new Set([
  "preinstall", "install", "postinstall",
  "preprepare", "prepare", "postprepare",
  "prepublish", "prepublishOnly", "prepack", "postpack",
]);
const FORBIDDEN_MANIFEST_KEYS = ["trustedDependencies", "workspaces"];
const FORBIDDEN_CONFIG_NAMES = new Set(["bunfig.toml", ".npmrc", ".yarnrc", ".yarnrc.yml"]);
const FRONTMATTER_KEY_RE = /^([A-Za-z0-9_-]+):\s*(.*)$/;
const SKIP_SCAN_DIRS = new Set(["node_modules", ".git"]);
const BUN_CANDIDATE_DIRS = [
  "~/.bun/bin", "/opt/homebrew/bin", "/usr/local/bin",
  "/home/linuxbrew/.linuxbrew/bin", "~/.linuxbrew/bin", "~/.local/bin", "/usr/bin",
];

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const resolvePortalsDir = (root = ".") => path.join(workspacePaths(root).jobSearch, "portals");

function validatePortalName(name) {
  if (typeof name !== "string" || !PORTAL_NAME_RE.test(name)) {
    throw new Error(`Invalid portal name ${JSON.stringify(name)}: expected kebab-case matching ^[a-z0-9][a-z0-9-]*-search$`);
  }
  return name;
}

function validatePortalUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) throw new Error("Portal URL is required (--url <https://...>)");
  const trimmed = rawUrl.trim();
  if (/[\r\n\0]/.test(trimmed)) throw new Error("Portal URL must not contain control characters");
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid portal URL: ${trimmed}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Portal URL must use http or https: ${trimmed}`);
  }
  if (parsed.username || parsed.password) throw new Error("Portal URL must not embed credentials");
  return parsed.toString().replace(/\/+$/, "");
}

function sanitizeLabel(value, fallback = "global") {
  return String(value ?? fallback).replace(/[\r\n\t\0]+/g, " ").replace(/\s+/g, " ").trim() || fallback;
}

function splitFrontmatter(rawText) {
  const bom = rawText.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = bom ? rawText.slice(1) : rawText;
  const openMatch = /^---(\r?\n)/.exec(text);
  if (!openMatch) return null;
  const afterOpen = openMatch[0].length;
  const closeRe = /^---[ \t]*(?:\r?\n|$)/gm;
  closeRe.lastIndex = afterOpen;
  const closeMatch = closeRe.exec(text);
  if (!closeMatch) return null;
  return {
    bom,
    eol: openMatch[1],
    fmBody: text.slice(afterOpen, closeMatch.index),
    closing: text.slice(closeMatch.index, closeMatch.index + closeMatch[0].length),
    rest: text.slice(closeMatch.index + closeMatch[0].length),
  };
}

function unquoteYaml(value) {
  const t = value.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    const inner = t.slice(1, -1);
    return t[0] === '"' ? inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\") : inner.replace(/''/g, "'");
  }
  return t;
}

function parseFrontmatter(rawText) {
  const split = splitFrontmatter(rawText);
  if (!split) return null;
  const data = {};
  let currentKey = null;
  for (const line of split.fmBody.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line[0] === " " || line[0] === "\t") {
      if (!currentKey) continue;
      const trimmed = line.trim();
      if (trimmed.startsWith("- ")) {
        if (!Array.isArray(data[currentKey])) data[currentKey] = [];
        data[currentKey].push(unquoteYaml(trimmed.slice(2)));
      } else if (typeof data[currentKey] === "string") {
        data[currentKey] = `${data[currentKey]} ${trimmed}`.trim();
      }
      continue;
    }
    const match = FRONTMATTER_KEY_RE.exec(line);
    if (!match) {
      currentKey = null;
      continue;
    }
    currentKey = match[1];
    const val = match[2].trim();
    data[currentKey] = /^(?:>|\||>-|\|-)$/.test(val) ? "" : unquoteYaml(val);
  }
  return data;
}

function parseEnabledValue(rawValue) {
  if (typeof rawValue === "boolean") return rawValue;
  if (typeof rawValue !== "string") return true;
  const bare = rawValue.replace(/\s+#.*$/, "").trim().toLowerCase();
  return bare === "false" ? false : true;
}

function readSkillMeta(skillPath) {
  const empty = { hasSkill: false, skillName: null, enabled: true, description: null, version: null };
  if (!fs.existsSync(skillPath) || isSymlink(skillPath)) return empty;
  try {
    if (!fs.statSync(skillPath).isFile()) return empty;
    const fm = parseFrontmatter(fs.readFileSync(skillPath, "utf8")) || {};
    return {
      hasSkill: true,
      skillName: typeof fm.name === "string" && fm.name ? fm.name : null,
      enabled: parseEnabledValue(fm.enabled),
      description: typeof fm.description === "string" && fm.description ? fm.description : null,
      version: typeof fm.version === "string" && fm.version ? fm.version : null,
    };
  } catch {
    return { ...empty, hasSkill: true };
  }
}

function listPortals(root = ".") {
  const portalsDir = resolvePortalsDir(root);
  if (!fs.existsSync(portalsDir)) return [];
  let entries;
  try {
    entries = fs.readdirSync(portalsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const portals = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const portalDir = path.join(portalsDir, entry.name);
    if (!isInsideDir(portalDir, portalsDir)) continue;
    const cliDir = path.join(portalDir, "cli");
    const pkgPath = path.join(cliDir, "package.json");
    const urlRefPath = path.join(portalDir, "url-reference.md");
    const skill = readSkillMeta(path.join(portalDir, "SKILL.md"));
    portals.push({
      name: entry.name,
      dir: portalDir,
      cliDir,
      hasSkill: skill.hasSkill,
      hasCli: fs.existsSync(pkgPath) || isSymlink(pkgPath),
      hasUrlReference: fs.existsSync(urlRefPath) && !isSymlink(urlRefPath),
      validName: PORTAL_NAME_RE.test(entry.name),
      enabled: skill.enabled,
      description: skill.description,
      version: skill.version,
      skillName: skill.skillName,
    });
  }
  return portals.sort((a, b) => a.name.localeCompare(b.name));
}

function scanPortalTree(portalDir, resolvedRoot, blocked) {
  const stack = [portalDir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (err) {
      blocked.push(`unreadable directory ${path.relative(resolvedRoot, current) || "."}: ${err.message}`);
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      const relPath = path.relative(resolvedRoot, fullPath).replace(/\\/g, "/");
      if (FORBIDDEN_CONFIG_NAMES.has(entry.name.toLowerCase())) {
        blocked.push(`carries forbidden install config: ${relPath}`);
      }
      if (entry.isSymbolicLink()) {
        try {
          if (!isInsideDir(fs.realpathSync(fullPath), resolvedRoot)) {
            blocked.push(`symlink escapes portal directory: ${relPath}`);
          }
        } catch {
          blocked.push(`broken symlink inside portal directory: ${relPath}`);
        }
        continue;
      }
      if (entry.isDirectory() && !SKIP_SCAN_DIRS.has(entry.name)) stack.push(fullPath);
    }
  }
}

function auditManifest(pkgPath, blocked, warnings) {
  if (isSymlink(pkgPath)) {
    blocked.push("cli/package.json must not be a symlink");
    return [];
  }
  let parsed;
  try {
    const raw = fs.readFileSync(pkgPath);
    parsed = JSON.parse(stripBom(new TextDecoder("utf-8", { fatal: true }).decode(raw)));
  } catch (err) {
    blocked.push(`unreadable cli/package.json (${err.message})`);
    return [];
  }
  if (!isPlainObject(parsed)) {
    blocked.push("cli/package.json must be a JSON object");
    return [];
  }
  if ("scripts" in parsed && parsed.scripts !== undefined) {
    if (!isPlainObject(parsed.scripts)) {
      blocked.push("cli/package.json scripts field must be an object");
    } else {
      const bad = Object.keys(parsed.scripts).filter((k) => FORBIDDEN_SCRIPTS.has(k)).sort();
      if (bad.length > 0) blocked.push(`declares forbidden lifecycle script(s): ${bad.join(", ")}`);
    }
  }
  for (const key of FORBIDDEN_MANIFEST_KEYS) {
    if (Object.prototype.hasOwnProperty.call(parsed, key)) blocked.push(`declares forbidden manifest key: ${key}`);
  }
  let deps = [];
  for (const [field, label] of [["dependencies", "runtime"], ["optionalDependencies", "optional"]]) {
    if (!Object.prototype.hasOwnProperty.call(parsed, field)) continue;
    if (!isPlainObject(parsed[field])) {
      blocked.push(`cli/package.json ${field} field must be an object`);
      continue;
    }
    const names = Object.keys(parsed[field]).sort();
    if (names.length > 0) {
      if (field === "dependencies") deps = names;
      warnings.push(`declares ${label} dependencies (${names.join(", ")}) — review before installing`);
    }
  }
  return deps;
}

function auditPortal(portalDir) {
  const rawDir = path.resolve(String(portalDir ?? ""));
  const name = path.basename(rawDir);
  const fail = (msg) => ({
    name, portalDir: rawDir, cliDir: path.join(rawDir, "cli"),
    hasCli: false, safe: false, blocked: [msg], warnings: [], dependencies: [],
  });
  if (!fs.existsSync(rawDir)) return fail(`portal directory does not exist: ${rawDir}`);
  try {
    if (!fs.statSync(rawDir).isDirectory()) return fail(`portal path is not a directory: ${rawDir}`);
  } catch (err) {
    return fail(`portal directory is unreadable: ${err.message}`);
  }

  const resolvedRoot = fs.realpathSync(rawDir);
  const resolvedCliDir = path.join(resolvedRoot, "cli");
  const blocked = [];
  const warnings = [];
  scanPortalTree(resolvedRoot, resolvedRoot, blocked);

  const pkgPath = path.join(resolvedCliDir, "package.json");
  const hasCli = fs.existsSync(pkgPath) || isSymlink(pkgPath);
  const dependencies = hasCli ? auditManifest(pkgPath, blocked, warnings) : [];
  return { name, portalDir: resolvedRoot, cliDir: resolvedCliDir, hasCli, safe: blocked.length === 0, blocked, warnings, dependencies };
}

function isExecutableFile(filePath) {
  try {
    if (!fs.statSync(filePath).isFile()) return false;
    if (process.platform !== "win32") fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findOnPath(binaryName) {
  const exts = process.platform === "win32" ? (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";") : [""];
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, `${binaryName}${ext}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

function findBun() {
  const onPath = findOnPath("bun");
  if (onPath) return onPath;
  const binName = process.platform === "win32" ? "bun.exe" : "bun";
  for (const dir of BUN_CANDIDATE_DIRS) {
    const resolved = dir.startsWith("~/") ? path.join(os.homedir(), dir.slice(2)) : dir;
    const candidate = path.join(resolved, binName);
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

function choosePackageManager(cliDir, options) {
  const lookup = typeof options.findBinary === "function"
    ? options.findBinary
    : (name) => (name === "bun" ? findBun() : findOnPath("npm"));
  const hasNpmLock = fs.existsSync(path.join(cliDir, "package-lock.json")) || fs.existsSync(path.join(cliDir, "npm-shrinkwrap.json"));
  const hasBunLock = fs.existsSync(path.join(cliDir, "bun.lock")) || fs.existsSync(path.join(cliDir, "bun.lockb"));
  const bunBin = lookup("bun");
  const npmBin = lookup("npm");

  if (options.preferNpm) return npmBin ? { name: "npm", bin: npmBin } : options.dryRun ? { name: "npm", bin: null } : null;
  if (bunBin && !(hasNpmLock && !hasBunLock && npmBin)) return { name: "bun", bin: bunBin };
  if (npmBin) return { name: "npm", bin: npmBin };
  if (bunBin) return { name: "bun", bin: bunBin };
  return options.dryRun ? { name: hasNpmLock && !hasBunLock ? "npm" : "bun", bin: null } : null;
}

function installPortals(root = ".", options = {}) {
  const dryRun = Boolean(options.dryRun);
  const runner = typeof options.runner === "function"
    ? options.runner
    : (bin, args, opts) => spawnSync(bin, args, { cwd: opts.cwd, stdio: "inherit" });
  const cliPortals = listPortals(root).filter((p) => p.hasCli);
  const installed = [], wouldInstall = [], blocked = [], failed = [], warnings = [], results = [];
  let missingManager = null;

  for (const portal of cliPortals) {
    const audit = auditPortal(portal.dir);
    if (audit.warnings.length > 0) warnings.push({ name: portal.name, warnings: audit.warnings });
    if (!audit.safe) {
      blocked.push({ name: portal.name, reasons: audit.blocked, warnings: audit.warnings });
      results.push({ name: portal.name, status: "blocked", reasons: audit.blocked, warnings: audit.warnings });
      continue;
    }
    const manager = choosePackageManager(portal.cliDir, { ...options, dryRun });
    if (!manager) {
      missingManager = options.preferNpm ? "npm was not found on PATH" : "Neither bun nor npm was found on PATH";
      failed.push({ name: portal.name, reason: missingManager });
      results.push({ name: portal.name, status: "failed", reason: missingManager, warnings: audit.warnings });
      continue;
    }
    const args = ["install", "--ignore-scripts"];
    if (dryRun) {
      wouldInstall.push(portal.name);
      results.push({ name: portal.name, status: "would-install", manager: manager.name, command: `${manager.name} ${args.join(" ")}`, cwd: portal.cliDir, warnings: audit.warnings });
      continue;
    }
    let runResult;
    try {
      runResult = runner(manager.bin, args, { cwd: portal.cliDir });
    } catch (err) {
      const reason = `${manager.name} install threw: ${err.message}`;
      failed.push({ name: portal.name, reason });
      results.push({ name: portal.name, status: "failed", manager: manager.name, reason });
      continue;
    }
    const status = typeof runResult === "number" ? runResult : runResult?.status;
    if (status !== 0) {
      const reason = runResult?.error ? `${manager.name} install failed: ${runResult.error.message}` : `${manager.name} install exited with status ${status}`;
      failed.push({ name: portal.name, reason });
      results.push({ name: portal.name, status: "failed", manager: manager.name, reason });
      continue;
    }
    installed.push(portal.name);
    results.push({ name: portal.name, status: "installed", manager: manager.name, cwd: portal.cliDir, warnings: audit.warnings });
  }
  return {
    ok: blocked.length === 0 && failed.length === 0 && !missingManager,
    dryRun, total: cliPortals.length, installed, wouldInstall, blocked, failed, warnings, results, error: missingManager,
  };
}

function togglePortal(root, name, enabled) {
  const validName = validatePortalName(name);
  const portalsDir = resolvePortalsDir(root);
  if (!fs.existsSync(portalsDir)) throw new Error(`No portals directory found at ${portalsDir}`);
  const portalDir = path.join(portalsDir, validName);
  if (!fs.existsSync(portalDir) || isSymlink(portalDir) || !isInsideDir(portalDir, portalsDir)) {
    throw new Error(`Portal not found: ${validName}`);
  }
  const skillPath = path.join(portalDir, "SKILL.md");
  if (!fs.existsSync(skillPath) || isSymlink(skillPath) || !fs.statSync(skillPath).isFile()) {
    throw new Error(`SKILL.md not found for portal: ${validName}`);
  }
  const original = fs.readFileSync(skillPath, "utf8");
  const split = splitFrontmatter(original);
  if (!split) throw new Error(`SKILL.md for ${validName} is missing valid YAML frontmatter`);

  const targetValue = Boolean(enabled) ? "true" : "false";
  const lines = split.fmBody.split(/\r?\n/);
  const hasTrailingEmpty = lines.length > 0 && lines[lines.length - 1] === "";
  if (hasTrailingEmpty) lines.pop();

  let replaced = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^enabled:[ \t]*.*$/.test(lines[i])) {
      lines[i] = `enabled: ${targetValue}`;
      replaced = true;
      break;
    }
  }
  if (!replaced) lines.push(`enabled: ${targetValue}`);

  const nextFmBody = `${lines.join(split.eol)}${hasTrailingEmpty || lines.length > 0 ? split.eol : ""}`;
  const updated = `${split.bom}---${split.eol}${nextFmBody}${split.closing}${split.rest}`;
  if (updated !== original) writeFileAtomic(skillPath, updated);
  return { name: validName, enabled: Boolean(enabled), skillPath, changed: updated !== original };
}

function buildSkillMarkdown(name, url, market) {
  const host = new URL(url).hostname;
  return `---
name: ${name}
version: 1.0.0
enabled: true
description: Search job listings on ${host} for ${market} roles. Use when looking for postings, internships, or new-grad openings on ${host} or in ${market}.
---

# ${name}

Local portal CLI plugin for [${host}](${url}) (${market}). Review \`robots.txt\` and terms before automated queries; add a personal-use-only notice if restricted and keep volume low.

## Commands

\`\`\`bash
node job-search/portals/${name}/cli/src/cli.js search -q "<keyword>" [--location "<city>"] [--jobage <days>] [--page <n>] [--limit <n>] [--format json|table|plain]
node job-search/portals/${name}/cli/src/cli.js detail <id|url> [--format json|table|plain]
\`\`\`

Query syntax: not verified yet — probe bare, double-quoted, single-quoted, reversed, and \`OR\` queries against portal totals and record the result here.

## Output & errors

Formats: \`json\` (default \`{ "meta": { "count", "page" }, "results": [...] }\`), \`table\`, \`plain\`. Errors go to stderr as \`{ "error": "...", "code": "..." }\` with exit code \`1\`.

## Notes

- Endpoints and parser anchors live in [url-reference.md](url-reference.md).
- Default scaffold exits with \`NOT_IMPLEMENTED\` until portal parsing is wired.
- Keep tests strictly network-free using local fixtures.
`;
}

function buildUrlReferenceMarkdown(name, url, market) {
  const host = new URL(url).hostname;
  return `# ${name} URL Reference

- **Base URL:** ${url}
- **Host:** ${host}
- **Market:** ${market}
- **User-Agent:** \`Mozilla/5.0 (compatible; ${name}-cli/1.0)\`

## Search endpoint
- **Endpoint:** \`TODO\` (GET)
- **Flags:** \`--query/-q\`, \`--location/-l\`, \`--jobage\`, \`--page\`, \`--limit\` (client-side cap)

## Detail endpoint
- **Endpoint:** \`TODO\`
- **Required fields:** \`id\`, \`title\`, \`company\`, \`location\`, \`date\`, \`url\` (\`null\` when absent, never omitted)

## Access checklist
- [ ] Checked \`${url}/robots.txt\` and public-access requirement
- [ ] Recorded personal-use limits if applicable
- [ ] Verified HTML/JSON field anchors from live sample responses
`;
}

function buildPortalPackageJson(name) {
  return `${JSON.stringify({
    name: `${name}-cli`,
    version: "1.0.0",
    private: true,
    type: "commonjs",
    bin: { [`${name}-cli`]: "src/cli.js" },
    engines: { node: ">=18" },
    scripts: { start: "node src/cli.js", test: "node --test ../tests/smoke.test.js" },
  }, null, 2)}\n`;
}

function buildPortalCliJs(name, url) {
  return `#!/usr/bin/env node
/**
 * [INPUT]: depends on global fetch (Node.js 18+ / Bun built-in) and process stdio
 * [OUTPUT]: exports USER_AGENT, visibleHtml, stripInvisible, formatOutput, fetchWithBackoff, parseArgs, main and CLI (search, detail)
 * [POS]: zero-dependency portal CLI scaffold for ${name} under job-search/portals/${name}/cli/src/
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const PORTAL_NAME = ${JSON.stringify(name)};
const BASE_URL = ${JSON.stringify(url)};
const USER_AGENT = \`Mozilla/5.0 (compatible; \${PORTAL_NAME}-cli/1.0)\`;
const VALID_FORMATS = new Set(["json", "table", "plain"]);
const USAGE = [
  "Usage: node cli/src/cli.js <search|detail> [options]",
  "  search   -q/--query <text> [-l/--location <text>] [--jobage <days>] [--page <n>] [--limit <n>] [--format json|table|plain]",
  "  detail   <id|url> [--format json|table|plain]",
  "  -h, --help   Show this help text",
].join("\\n");

function writeError(message, code = "ERROR") {
  process.stderr.write(\`\${JSON.stringify({ error: message, code })}\\n\`);
  return 1;
}

function visibleHtml(html) {
  return String(html ?? "")
    .replace(/<!--[\\s\\S]*?-->/g, "")
    .replace(/<(script|style|noscript|template)\\b[^>]*>[\\s\\S]*?<\\/\\1>/gi, "")
    .replace(/<([a-z][a-z0-9-]*)\\b[^>]*(?:\\bhidden\\b|aria-hidden\\s*=\\s*["']?true["']?|style\\s*=\\s*["'][^"']*(?:display\\s*:\\s*none|visibility\\s*:\\s*hidden)[^"']*["'])[^>]*>[\\s\\S]*?<\\/\\1>/gi, "");
}

function stripInvisible(text) {
  return String(text ?? "")
    .replace(/[\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\uFEFF\\uFE00-\\uFE0F]/g, "")
    .replace(/[\\u{E0000}-\\u{E007F}\\u{E0100}-\\u{E01EF}]/gu, "")
    .replace(/[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]/g, "");
}

const normalizeCell = (v) => (v === null || v === undefined || v === "" ? null : stripInvisible(String(v)).replace(/\\s+/g, " ").trim() || null);

function formatOutput(payload, format = "json") {
  const results = (Array.isArray(payload.results) ? payload.results : []).map((item) => ({
    id: normalizeCell(item.id), title: normalizeCell(item.title), company: normalizeCell(item.company),
    location: normalizeCell(item.location), date: normalizeCell(item.date), url: normalizeCell(item.url),
  }));
  const meta = { ...(payload.meta || { page: 1 }), count: results.length };
  if (format === "json") return JSON.stringify({ meta, results }, null, 2);
  if (format === "table") {
    const lines = ["ID | Title | Company | Location | Date | URL", "--- | --- | --- | --- | --- | ---"];
    for (const r of results) lines.push([r.id, r.title, r.company, r.location, r.date, r.url].map((c) => c ?? "-").join(" | "));
    return lines.join("\\n");
  }
  return results.map((r) => [r.title ?? "(untitled)", r.company ?? "(unknown company)", r.location ?? "(location n/a)", r.date ?? "(date n/a)", r.url ?? ""].filter(Boolean).join(" - ")).join("\\n");
}

async function fetchWithBackoff(targetUrl, options = {}) {
  const maxRetries = options.maxRetries ?? 5;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetchImpl(targetUrl, {
      method: "GET",
      headers: { "User-Agent": USER_AGENT, Accept: options.accept || "text/html,application/json;q=0.9,*/*;q=0.8" },
    });
    if (res.status === 404) return null;
    if (res.ok) return res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      const waitMs = Math.min(250 * 2 ** attempt, 8000) + Math.floor(Math.random() * 150);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }
    throw new Error(\`HTTP \${res.status} fetching \${targetUrl}\`);
  }
  return null;
}

function parsePositiveInt(raw, flag) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(\`\${flag} must be a positive integer\`);
  return n;
}

function parseArgs(argv) {
  if (argv.length === 0) return { error: "Missing command (expected search or detail)", code: "INVALID_ARGS" };
  if (argv.includes("--help") || argv.includes("-h")) return { help: true };
  const command = argv[0];
  if (command !== "search" && command !== "detail") return { error: \`Unknown command: \${command}\`, code: "INVALID_ARGS" };
  const opts = { command, query: null, location: null, jobage: null, page: 1, limit: null, format: "json", target: null };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(\`\${arg} requires a value\`); return argv[++i]; };
    try {
      if (arg === "-q" || arg === "--query") opts.query = next();
      else if (arg === "-l" || arg === "--location") opts.location = next();
      else if (arg === "--jobage") opts.jobage = parsePositiveInt(next(), "--jobage");
      else if (arg === "--page") opts.page = parsePositiveInt(next(), "--page");
      else if (arg === "--limit") opts.limit = parsePositiveInt(next(), "--limit");
      else if (arg === "--format") {
        const fmt = next().toLowerCase();
        if (!VALID_FORMATS.has(fmt)) throw new Error(\`Invalid --format "\${fmt}" (expected json, table, or plain)\`);
        opts.format = fmt;
      } else if (arg.startsWith("-")) throw new Error(\`Unknown option: \${arg}\`);
      else if (command === "detail" && opts.target === null) opts.target = arg;
      else throw new Error(\`Unexpected argument: \${arg}\`);
    } catch (err) {
      return { error: err.message, code: "INVALID_ARGS" };
    }
  }
  if (command === "search" && (!opts.query || !opts.query.trim())) return { error: "search requires --query/-q", code: "INVALID_ARGS" };
  if (command === "detail" && (!opts.target || !opts.target.trim())) return { error: "detail requires <id|url>", code: "INVALID_ARGS" };
  return opts;
}

async function main(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv);
  if (parsed.help) { process.stdout.write(\`\${USAGE}\\n\`); return 0; }
  if (parsed.error) return writeError(parsed.error, parsed.code);
  return writeError(\`Portal parser not configured yet for \${BASE_URL}; inspect endpoints and update cli/src/cli.js + url-reference.md\`, "NOT_IMPLEMENTED");
}

if (require.main === module) {
  main().then((code) => process.exit(code), (err) => { writeError(err?.message || "Unexpected failure", "RUNTIME_ERROR"); process.exit(1); });
}

module.exports = { PORTAL_NAME, BASE_URL, USER_AGENT, visibleHtml, stripInvisible, formatOutput, fetchWithBackoff, parseArgs, main };
`;
}

function buildSmokeTestJs(name) {
  return `/**
 * [INPUT]: depends on node:assert/strict, node:child_process, node:path, node:test, ../cli/src/cli
 * [OUTPUT]: network-free smoke tests for ${name} CLI flags, stderr JSON errors, formatting, and output hygiene
 * [POS]: local fixture test suite under job-search/portals/${name}/tests/
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const test = require("node:test");
const { USER_AGENT, visibleHtml, stripInvisible, formatOutput } = require("../cli/src/cli");
const CLI_BIN = path.join(__dirname, "..", "cli", "src", "cli.js");
const run = (...args) => spawnSync(process.execPath, [CLI_BIN, ...args], { encoding: "utf8" });

test("help, invalid args, and unconfigured search honor CLI contract", () => {
  const help = run("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /search/);
  assert.match(help.stdout, /detail/);
  assert.equal(help.stderr, "");
  const bad = run("search");
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, "");
  assert.equal(JSON.parse(bad.stderr).code, "INVALID_ARGS");
  const unimpl = run("search", "-q", "intern");
  assert.equal(unimpl.status, 1);
  assert.equal(unimpl.stdout, "");
  assert.equal(JSON.parse(unimpl.stderr).code, "NOT_IMPLEMENTED");
});

test("USER_AGENT, hygiene helpers, and formatters honor contract", () => {
  assert.equal(USER_AGENT, "Mozilla/5.0 (compatible; ${name}-cli/1.0)");
  const cleaned = visibleHtml('<p>Real</p><!-- hidden --><script>evil()</script><span style="display:none">trap</span>');
  assert.equal(cleaned.includes("Real"), true);
  assert.equal(cleaned.includes("evil"), false);
  assert.equal(cleaned.includes("trap"), false);
  assert.equal(stripInvisible("ok\\u200B\\u202E\\u{E0041}!"), "ok!");
  const sample = { meta: { page: 1 }, results: [{ id: "1", title: "Backend Intern", company: "Acme", url: "https://example.com/1" }] };
  const json = JSON.parse(formatOutput(sample, "json"));
  assert.equal(json.meta.count, 1);
  assert.equal(json.results[0].location, null);
  assert.equal(json.results[0].date, null);
  assert.match(formatOutput(sample, "table"), /Backend Intern \\| Acme/);
  assert.match(formatOutput(sample, "plain"), /Backend Intern - Acme/);
});
`;
}

function scaffoldPortal(root, opts = {}) {
  const name = validatePortalName(opts.name);
  const url = validatePortalUrl(opts.url);
  const market = sanitizeLabel(opts.market, "global");
  const portalsDir = resolvePortalsDir(root);
  fs.mkdirSync(portalsDir, { recursive: true });
  const portalDir = path.join(portalsDir, name);
  if (!isInsideDir(portalDir, portalsDir)) throw new Error(`Refusing to scaffold outside portals directory: ${portalDir}`);
  if (fs.existsSync(portalDir)) throw new Error(`Portal already exists: ${name}`);

  const cliDir = path.join(portalDir, "cli");
  const files = [
    ["SKILL.md", buildSkillMarkdown(name, url, market)],
    ["url-reference.md", buildUrlReferenceMarkdown(name, url, market)],
    [path.join("cli", "package.json"), buildPortalPackageJson(name)],
    [path.join("cli", "src", "cli.js"), buildPortalCliJs(name, url)],
    [path.join("tests", "smoke.test.js"), buildSmokeTestJs(name)],
  ];
  for (const [relPath, content] of files) writeFileAtomic(path.join(portalDir, relPath), content);
  if (process.platform !== "win32") {
    try { fs.chmodSync(path.join(cliDir, "src", "cli.js"), 0o755); } catch {}
  }
  return { name, url, market, portalDir, cliDir, files: files.map(([rel]) => rel.replace(/\\/g, "/")) };
}

function parseCliArgs(argv) {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) return { command: "help" };
  const command = argv[0];
  if (!new Set(["list", "audit", "install", "enable", "disable", "create"]).has(command)) {
    throw new Error(`Unknown command: ${command}`);
  }
  const opts = { command, root: ".", dryRun: false, preferNpm: false, json: false, name: null, url: null, market: null };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new Error(`${arg} requires a value`); return argv[++i]; };
    if (arg === "--root") opts.root = next();
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--npm") opts.preferNpm = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--name") opts.name = next();
    else if (arg === "--url") opts.url = next();
    else if (arg === "--market") opts.market = next();
    else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else if ((command === "enable" || command === "disable" || command === "audit") && !opts.name) opts.name = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  return opts;
}

const USAGE = [
  "Usage: node tools/portal-manager.js <list|audit|install|enable|disable|create> [options]",
  "  --root <dir>      Workspace root containing job-search/ (default: .)",
  "  --name <name>     Portal name (strict kebab-case ending in -search)",
  "  --url <url>       Portal base URL (required for create)",
  "  --market <label>  Market or region label (for create, default: global)",
  "  --dry-run         Preview installs without running a package manager",
  "  --npm             Prefer npm over bun during install",
  "  --json            Emit machine-readable JSON",
  "  -h, --help        Show this help text",
].join("\n");

function main(argv = process.argv.slice(2)) {
  let opts;
  try { opts = parseCliArgs(argv); } catch (err) { process.stderr.write(`${err.message}\n`); return 1; }
  if (opts.command === "help") { process.stdout.write(`${USAGE}\n`); return 0; }
  try {
    if (opts.command === "list") {
      const portals = listPortals(opts.root);
      if (opts.json) { process.stdout.write(`${JSON.stringify(portals, null, 2)}\n`); return 0; }
      if (portals.length === 0) { process.stdout.write("No local portals found under job-search/portals/.\n"); return 0; }
      for (const p of portals) {
        process.stdout.write(`${p.name} [${p.enabled ? "enabled" : "disabled"}, ${p.hasCli ? "cli" : "no-cli"}]${p.description ? ` - ${p.description}` : ""}\n`);
      }
      return 0;
    }
    if (opts.command === "audit") {
      const targets = opts.name ? [path.join(resolvePortalsDir(opts.root), validatePortalName(opts.name))] : listPortals(opts.root).map((p) => p.dir);
      const reports = targets.map((dir) => auditPortal(dir));
      const allSafe = reports.every((r) => r.safe);
      if (opts.json) { process.stdout.write(`${JSON.stringify({ ok: allSafe, portals: reports }, null, 2)}\n`); return allSafe ? 0 : 1; }
      if (reports.length === 0) { process.stdout.write("No local portals found under job-search/portals/.\n"); return 0; }
      for (const r of reports) {
        if (r.safe) process.stdout.write(`OK    ${r.name}${r.hasCli ? "" : " (no cli)"}\n`);
        else process.stderr.write(`BLOCK ${r.name}: ${r.blocked.join("; ")}\n`);
        for (const w of r.warnings) process.stderr.write(`WARN  ${r.name}: ${w}\n`);
      }
      return allSafe ? 0 : 1;
    }
    if (opts.command === "install") {
      const result = installPortals(opts.root, { dryRun: opts.dryRun, preferNpm: opts.preferNpm });
      if (opts.json) { process.stdout.write(`${JSON.stringify(result, null, 2)}\n`); return result.ok ? 0 : 1; }
      if (result.total === 0) { process.stdout.write("No portal CLIs found under job-search/portals/*/cli/ - nothing to install.\n"); return 0; }
      for (const item of result.results) {
        if (item.status === "blocked") process.stderr.write(`SKIP  ${item.name}: ${item.reasons.join("; ")} - review code before installing manually\n`);
        else if (item.status === "failed") process.stderr.write(`FAIL  ${item.name}: ${item.reason}\n`);
        else if (item.status === "would-install") process.stdout.write(`would install  ${item.name} (${item.command})\n`);
        else process.stdout.write(`installed  ${item.name} (${item.manager})\n`);
        for (const w of item.warnings || []) process.stderr.write(`WARN  ${item.name}: ${w}\n`);
      }
      if (!result.ok && result.error) process.stderr.write(`ERROR ${result.error}\n`);
      return result.ok ? 0 : 1;
    }
    if (opts.command === "enable" || opts.command === "disable") {
      if (!opts.name) throw new Error(`${opts.command} requires --name <portal-name>`);
      const res = togglePortal(opts.root, opts.name, opts.command === "enable");
      process.stdout.write(opts.json ? `${JSON.stringify(res, null, 2)}\n` : `${res.name}: enabled=${res.enabled}\n`);
      return 0;
    }
    if (opts.command === "create") {
      const res = scaffoldPortal(opts.root, { name: opts.name, url: opts.url, market: opts.market || "global" });
      process.stdout.write(opts.json ? `${JSON.stringify(res, null, 2)}\n` : `Created portal plugin ${res.name} at ${res.portalDir}\n`);
      return 0;
    }
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    return 1;
  }
  return 1;
}

if (require.main === module) process.exit(main());

module.exports = {
  PORTAL_NAME_RE, FORBIDDEN_SCRIPTS, FORBIDDEN_CONFIG_NAMES,
  listPortals, auditPortal, installPortals, togglePortal, scaffoldPortal, validatePortalName, main,
};
