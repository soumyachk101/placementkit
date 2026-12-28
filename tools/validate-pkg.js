/**
 * [INPUT]: depends on node:fs, node:path, and tools/lib/fs-utils.js
 * [OUTPUT]: exports validateRepo, parseFrontmatter, extractRelativeLinks, formatReport, parseCliArgs, main, and validation constants
 * [POS]: package-launch integrity checker under tools/ verifying metadata, branding, plugin.json, links, ignore rules, and upstream leaks
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { stripBom } = require("./lib/fs-utils");

const DEFAULT_ROOT = path.resolve(__dirname, "..");

const FORBIDDEN_LIFECYCLE_SCRIPTS = new Set([
  "preinstall",
  "install",
  "postinstall",
  "preuninstall",
  "uninstall",
  "postuninstall",
  "preprepare",
  "prepare",
  "postprepare",
  "prepublish",
  "prepublishOnly",
  "prepack",
  "postpack",
  "preversion",
  "version",
  "postversion",
]);

const REQUIRED_GITIGNORE_RULES = [
  { label: "job-search/", kind: "dir", token: "job-search" },
  { label: "salary-data.json", kind: "file", token: "salary-data.json" },
  { label: "reports/", kind: "dir", token: "reports" },
];

const SCAN_TARGETS = [
  "README.md",
  "lib",
  "skill",
  "skills",
  "tools",
  "templates",
  "mcp",
  "bin",
  "plugin.json",
  ".claude-plugin",
];

const PACKAGE_BRANDING_FIELDS = ["author", "repository", "homepage"];
const EXPECTED_AUTHOR_NAME = "Soumya Chakraborty";

const SCAN_EXCLUDES = new Set([
  "LICENSE",
  "tools/validate-pkg.js",
  "tests/validate-pkg.test.js",
]);

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
]);

const FORBIDDEN_PATTERNS = [
  { label: "ai-job-search", regex: /ai-job-search/i },
  { label: "community-portals", regex: /community-portals/i },
  { label: "ko-fi", regex: /ko-fi/i },
  { label: "Mads Lorentzen", regex: /mads\s*lorentzen/i },
  { label: "Mads", regex: /\bmads\b/i },
  { label: "Lorentzen", regex: /\blorentzen\b/i },
  { label: "mcp__", regex: /mcp__/i },
  { label: "gmail-sync", regex: /gmail-sync/i },
  { label: "notion-sync", regex: /notion-sync/i },
];

const EXTERNAL_SCHEME_RE = /^(?:https?|mailto|tel|data|ftp|file|javascript):/i;
const COPYRIGHT_RE = /copyright\s+(?:\(c\)|©)?\s*\d{4}\b\s+\S+/i;

function toPosixRel(rootDir, absPath) {
  return path.relative(rootDir, absPath).split(path.sep).join("/");
}

function isWithinRoot(rootDir, targetPath) {
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function createCollector() {
  const errors = [];
  const warnings = [];
  const checks = {};
  function addError(check, file, message) {
    errors.push({ check, file, message });
    checks[check] = (checks[check] || 0) + 1;
  }
  function addWarning(check, file, message) {
    warnings.push({ check, file, message });
  }
  function ensureCheck(name) {
    if (!(name in checks)) checks[name] = 0;
  }
  return { errors, warnings, checks, addError, addWarning, ensureCheck };
}

function readUtf8(filePath) {
  return stripBom(fs.readFileSync(filePath, "utf8"));
}

function parseJsonObject(filePath) {
  const parsed = JSON.parse(readUtf8(filePath));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("expected a JSON object");
  }
  return parsed;
}

function checkLifecycleScripts(pkg, relFile, checkName, collector) {
  if (!pkg.scripts || typeof pkg.scripts !== "object" || Array.isArray(pkg.scripts)) {
    return;
  }
  for (const scriptName of Object.keys(pkg.scripts)) {
    if (FORBIDDEN_LIFECYCLE_SCRIPTS.has(scriptName)) {
      collector.addError(
        checkName,
        relFile,
        `forbidden lifecycle script "${scriptName}" is not allowed`
      );
    }
  }
}

function findForbiddenPatterns(text) {
  const hits = [];
  for (const pattern of FORBIDDEN_PATTERNS) {
    if (pattern.regex.test(text)) hits.push(pattern.label);
  }
  return hits;
}

function collectMetadataValues(value, out = []) {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectMetadataValues(item, out);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectMetadataValues(item, out);
  }
  return out;
}

function checkPackageBranding(pkg, collector) {
  for (const field of PACKAGE_BRANDING_FIELDS) {
    if (!(field in pkg)) continue;
    for (const text of collectMetadataValues(pkg[field])) {
      for (const label of findForbiddenPatterns(text)) {
        collector.addError("package", "package.json", `${field} contains forbidden upstream reference "${label}"`);
      }
    }
  }
}

function extractAuthorName(author) {
  if (typeof author === "string") return author.trim();
  if (author && typeof author === "object" && !Array.isArray(author) && typeof author.name === "string") {
    return author.name.trim();
  }
  return "";
}

function checkPluginJson(rootDir, collector) {
  const checkName = "plugin";
  collector.ensureCheck(checkName);
  const pluginPath = path.join(rootDir, "plugin.json");
  if (!fs.existsSync(pluginPath)) return;
  let plugin;
  try {
    plugin = parseJsonObject(pluginPath);
  } catch (err) {
    collector.addError(checkName, "plugin.json", `invalid JSON: ${err.message}`);
    return;
  }
  if (plugin.name !== "placementkit") {
    collector.addError(checkName, "plugin.json", `expected name "placementkit", got ${JSON.stringify(plugin.name)}`);
  }
  const authorName = extractAuthorName(plugin.author);
  if (!authorName) {
    collector.addError(checkName, "plugin.json", "missing non-empty author.name");
  } else if (authorName !== EXPECTED_AUTHOR_NAME) {
    collector.addError(checkName, "plugin.json", `expected author "${EXPECTED_AUTHOR_NAME}", got ${JSON.stringify(authorName)}`);
  }
}

function checkPackageJson(rootDir, collector) {
  const checkName = "package";
  collector.ensureCheck(checkName);
  const pkgPath = path.join(rootDir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    collector.addError(checkName, "package.json", "missing package.json");
    return;
  }
  let pkg;
  try {
    pkg = parseJsonObject(pkgPath);
  } catch (err) {
    collector.addError(checkName, "package.json", `invalid JSON: ${err.message}`);
    return;
  }
  if (pkg.name !== "placementkit") {
    collector.addError(checkName, "package.json", `expected name "placementkit", got ${JSON.stringify(pkg.name)}`);
  }
  if (pkg.license !== "MIT") {
    collector.addError(checkName, "package.json", `expected license "MIT", got ${JSON.stringify(pkg.license)}`);
  }
  if (!pkg.engines || typeof pkg.engines !== "object" || typeof pkg.engines.node !== "string" || !pkg.engines.node.trim()) {
    collector.addError(checkName, "package.json", "missing non-empty engines.node requirement");
  }
  const binEntries = [];
  if (typeof pkg.bin === "string") {
    binEntries.push(["placementkit", pkg.bin]);
  } else if (pkg.bin && typeof pkg.bin === "object" && !Array.isArray(pkg.bin)) {
    binEntries.push(...Object.entries(pkg.bin));
  }
  if (binEntries.length === 0) {
    collector.addError(checkName, "package.json", "missing bin entry");
  } else {
    for (const [cmd, target] of binEntries) {
      if (typeof target !== "string" || !target.trim()) {
        collector.addError(checkName, "package.json", `bin.${cmd} must be a non-empty relative path`);
        continue;
      }
      const resolved = path.resolve(rootDir, target);
      if (!isWithinRoot(rootDir, resolved)) {
        collector.addError(checkName, "package.json", `bin.${cmd} escapes package root: ${target}`);
      } else if (!fs.existsSync(resolved)) {
        collector.addError(checkName, "package.json", `bin.${cmd} target does not exist: ${target}`);
      }
    }
  }
  if (!Array.isArray(pkg.files) || pkg.files.length === 0) {
    collector.addError(checkName, "package.json", "files must be a non-empty array of package paths");
  } else {
    for (const entry of pkg.files) {
      if (typeof entry !== "string" || !entry.trim()) {
        collector.addError(checkName, "package.json", `invalid files entry: ${JSON.stringify(entry)}`);
        continue;
      }
      const resolved = path.resolve(rootDir, entry.replace(/\/+$/, ""));
      if (!isWithinRoot(rootDir, resolved)) {
        collector.addError(checkName, "package.json", `files entry escapes package root: ${entry}`);
      } else if (!fs.existsSync(resolved)) {
        collector.addError(checkName, "package.json", `files entry does not exist: ${entry}`);
      }
    }
  }
  checkPackageBranding(pkg, collector);
  checkLifecycleScripts(pkg, "package.json", checkName, collector);
}

function checkLicense(rootDir, collector) {
  const checkName = "license";
  collector.ensureCheck(checkName);
  const licensePath = path.join(rootDir, "LICENSE");
  if (!fs.existsSync(licensePath)) {
    collector.addError(checkName, "LICENSE", "missing LICENSE file");
    return;
  }

  let content;
  try {
    content = readUtf8(licensePath);
  } catch (err) {
    collector.addError(checkName, "LICENSE", `cannot read LICENSE: ${err.message}`);
    return;
  }

  if (!content.includes("MIT License")) {
    collector.addError(checkName, "LICENSE", 'LICENSE must contain "MIT License"');
  }
  if (!COPYRIGHT_RE.test(content)) {
    collector.addError(
      checkName,
      "LICENSE",
      "LICENSE must contain a copyright notice with year and holder"
    );
  }
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseFrontmatter(text) {
  const normalized = stripBom(String(text ?? "")).replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { ok: false, error: "missing opening YAML frontmatter delimiter (---)" };
  }
  const endIdx = normalized.indexOf("\n---", 3);
  if (endIdx === -1) {
    return { ok: false, error: "missing closing YAML frontmatter delimiter (---)" };
  }
  const afterClose = normalized.slice(endIdx + 4);
  if (afterClose !== "" && !afterClose.startsWith("\n")) {
    return { ok: false, error: "closing YAML frontmatter delimiter must stand on its own line" };
  }

  const lines = normalized.slice(4, endIdx).split("\n");
  const fields = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const match = /^([A-Za-z0-9_-]+):(.*)$/.exec(line);
    if (!match) {
      return { ok: false, error: `invalid frontmatter line: ${line}` };
    }
    const key = match[1];
    const rest = match[2].trim();
    if (rest === ">" || rest === "|") {
      const block = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || !lines[i + 1].trim())) {
        block.push(lines[i + 1].trim());
        i++;
      }
      fields[key] = block.join(" ").trim();
    } else {
      fields[key] = unquoteYamlScalar(rest);
    }
  }
  return { ok: true, fields };
}

function stripCodeFromMarkdown(text) {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const kept = [];
  let fenceChar = null;
  let fenceLen = 0;

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLen = marker.length;
        continue;
      }
      if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        fenceChar = null;
        fenceLen = 0;
        continue;
      }
    }
    if (fenceChar) continue;

    // Blank inline code spans while preserving the rest of the line.
    let sanitized = "";
    let i = 0;
    while (i < line.length) {
      if (line[i] === "`") {
        let j = i;
        while (j < line.length && line[j] === "`") j++;
        const tickLen = j - i;
        const closer = line.indexOf("`".repeat(tickLen), j);
        if (closer !== -1) {
          sanitized += " ";
          i = closer + tickLen;
          continue;
        }
      }
      sanitized += line[i];
      i++;
    }
    kept.push(sanitized);
  }
  return kept.join("\n");
}

function parseLinkDestination(rawDest) {
  const trimmed = rawDest.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("<")) {
    const closeIdx = trimmed.indexOf(">");
    if (closeIdx === -1) return null;
    return trimmed.slice(1, closeIdx).trim();
  }
  // Drop optional markdown link title ("..." or '...').
  const titleSplit = /\s+(?:"[^"]*"|'[^']*')\s*$/.exec(trimmed);
  return (titleSplit ? trimmed.slice(0, titleSplit.index) : trimmed).trim();
}

function extractRelativeLinks(markdownText) {
  const scrubbed = stripCodeFromMarkdown(markdownText);
  const links = [];
  let idx = 0;
  while (idx < scrubbed.length) {
    const marker = scrubbed.indexOf("](", idx);
    if (marker === -1) break;
    let cursor = marker + 2;
    let depth = 0;
    while (cursor < scrubbed.length) {
      const ch = scrubbed[cursor];
      if (ch === "\\" && cursor + 1 < scrubbed.length) {
        cursor += 2;
        continue;
      }
      if (ch === "(") depth++;
      else if (ch === ")") {
        if (depth === 0) break;
        depth--;
      } else if (ch === "\n") {
        cursor = -1;
        break;
      }
      cursor++;
    }
    if (cursor === -1 || cursor >= scrubbed.length) {
      idx = marker + 2;
      continue;
    }
    const rawDest = scrubbed.slice(marker + 2, cursor);
    idx = cursor + 1;

    const dest = parseLinkDestination(rawDest);
    if (!dest) continue;
    if (dest.startsWith("#")) continue;
    if (EXTERNAL_SCHEME_RE.test(dest)) continue;
    if (dest.startsWith("//")) continue;
    if (dest.includes("<") && dest.includes(">")) continue;

    const cleanPath = dest.split("#")[0].split("?")[0];
    if (!cleanPath) continue;
    let decoded = cleanPath;
    try {
      decoded = decodeURIComponent(cleanPath);
    } catch {
      decoded = cleanPath;
    }
    links.push(decoded);
  }
  return links;
}

function walkFiles(dirPath) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function checkSkillAndLinks(rootDir, collector) {
  collector.ensureCheck("skill");
  collector.ensureCheck("links");

  const skillFile = path.join(rootDir, "skill", "SKILL.md");
  if (!fs.existsSync(skillFile)) {
    collector.addError("skill", "skill/SKILL.md", "missing skill/SKILL.md");
  } else {
    const fm = parseFrontmatter(readUtf8(skillFile));
    if (!fm.ok) {
      collector.addError("skill", "skill/SKILL.md", fm.error);
    } else {
      if (!fm.fields.name) {
        collector.addError("skill", "skill/SKILL.md", "frontmatter missing non-empty name");
      }
      if (!fm.fields.description) {
        collector.addError(
          "skill",
          "skill/SKILL.md",
          "frontmatter missing non-empty description"
        );
      }
    }
  }

  const mdFiles = [];
  const readmePath = path.join(rootDir, "README.md");
  if (fs.existsSync(readmePath)) mdFiles.push(readmePath);
  for (const dirName of ["skill", "skills"]) {
    const dirPath = path.join(rootDir, dirName);
    if (!fs.existsSync(dirPath)) continue;
    for (const filePath of walkFiles(dirPath)) {
      if (filePath.toLowerCase().endsWith(".md")) mdFiles.push(filePath);
    }
  }

  for (const mdFile of mdFiles) {
    const relFile = toPosixRel(rootDir, mdFile);
    const content = readUtf8(mdFile);
    for (const linkTarget of extractRelativeLinks(content)) {
      const resolved = path.resolve(path.dirname(mdFile), linkTarget);
      if (!isWithinRoot(rootDir, resolved)) {
        collector.addError(
          "links",
          relFile,
          `relative link escapes repository root: ${linkTarget}`
        );
      } else if (!fs.existsSync(resolved)) {
        collector.addError(
          "links",
          relFile,
          `broken relative markdown link: ${linkTarget}`
        );
      }
    }
  }
}

function normalizeIgnoreRule(rawLine) {
  return rawLine.trim().replace(/^\/+/, "");
}

function ruleCoversTarget(ruleBody, spec) {
  const norm = normalizeIgnoreRule(ruleBody);
  if (spec.kind === "dir") {
    return (
      norm === spec.token ||
      norm === `${spec.token}/` ||
      norm === `${spec.token}/**` ||
      norm === `**/${spec.token}` ||
      norm === `**/${spec.token}/`
    );
  }
  return (
    norm === spec.token ||
    norm === `**/${spec.token}`
  );
}

function negationBypassesTarget(ruleBody, spec) {
  const norm = normalizeIgnoreRule(ruleBody);
  if (norm === "*" || norm === "**" || norm === "**/*") return true;
  if (spec.kind === "dir") {
    return (
      norm === spec.token ||
      norm === `${spec.token}/` ||
      norm.startsWith(`${spec.token}/`) ||
      norm.startsWith(`**/${spec.token}/`) ||
      norm === `**/${spec.token}`
    );
  }
  return norm === spec.token || norm.endsWith(`/${spec.token}`);
}

function checkGitignore(rootDir, collector) {
  const checkName = "gitignore";
  collector.ensureCheck(checkName);
  const gitignorePath = path.join(rootDir, ".gitignore");
  if (!fs.existsSync(gitignorePath)) {
    collector.addError(checkName, ".gitignore", "missing .gitignore");
    return;
  }

  const lines = readUtf8(gitignorePath).replace(/\r\n/g, "\n").split("\n");
  const ignores = [];
  const negations = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("!")) {
      negations.push(line.slice(1));
    } else {
      ignores.push(line);
    }
  }

  for (const spec of REQUIRED_GITIGNORE_RULES) {
    const covered = ignores.some((line) => ruleCoversTarget(line, spec));
    if (!covered) {
      collector.addError(
        checkName,
        ".gitignore",
        `missing required ignore rule for ${spec.label}`
      );
    }
    for (const neg of negations) {
      if (negationBypassesTarget(neg, spec)) {
        collector.addError(
          checkName,
          ".gitignore",
          `negation rule "!${neg}" bypasses required ignore for ${spec.label}`
        );
      }
    }
  }
}

function collectScanFiles(rootDir) {
  const files = [];
  for (const relTarget of SCAN_TARGETS) {
    const full = path.join(rootDir, relTarget);
    if (!fs.existsSync(full)) continue;
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) continue;
    if (stat.isFile()) {
      files.push(full);
    } else if (stat.isDirectory()) {
      files.push(...walkFiles(full));
    }
  }
  return files;
}

function isLikelyBinary(buf) {
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  return sample.includes(0);
}

function checkUpstreamLeaks(rootDir, collector) {
  const checkName = "upstream";
  collector.ensureCheck(checkName);

  for (const filePath of collectScanFiles(rootDir)) {
    const relFile = toPosixRel(rootDir, filePath);
    if (SCAN_EXCLUDES.has(relFile)) continue;
    if (BINARY_EXTENSIONS.has(path.extname(filePath).toLowerCase())) continue;

    let buf;
    try {
      buf = fs.readFileSync(filePath);
    } catch (err) {
      collector.addWarning(checkName, relFile, `could not read file: ${err.message}`);
      continue;
    }
    if (isLikelyBinary(buf)) continue;

    const lines = stripBom(buf.toString("utf8")).replace(/\r\n/g, "\n").split("\n");
    for (let i = 0; i < lines.length; i++) {
      for (const label of findForbiddenPatterns(lines[i])) {
        collector.addError(
          checkName,
          `${relFile}:${i + 1}`,
          `forbidden upstream reference "${label}" found`
        );
      }
    }
  }
}

function findPortalManifests(rootDir) {
  const manifests = [];
  const bases = [
    path.join(rootDir, "job-search", "portals"),
    path.join(rootDir, "portals"),
  ];
  for (const base of bases) {
    if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) continue;
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const directPkg = path.join(base, entry.name, "package.json");
      const cliPkg = path.join(base, entry.name, "cli", "package.json");
      if (fs.existsSync(directPkg)) manifests.push(directPkg);
      if (fs.existsSync(cliPkg)) manifests.push(cliPkg);
    }
  }
  return manifests;
}

function checkPortalManifests(rootDir, collector) {
  const checkName = "portals";
  collector.ensureCheck(checkName);

  for (const manifestPath of findPortalManifests(rootDir)) {
    const relFile = toPosixRel(rootDir, manifestPath);
    let pkg;
    try {
      pkg = parseJsonObject(manifestPath);
    } catch (err) {
      collector.addError(checkName, relFile, `invalid portal manifest JSON: ${err.message}`);
      continue;
    }
    checkLifecycleScripts(pkg, relFile, checkName, collector);
  }
}

function validateRepo(options = {}) {
  const rootDir = path.resolve(options.root || DEFAULT_ROOT);
  const strict = Boolean(options.strict);
  const collector = createCollector();

  checkPackageJson(rootDir, collector);
  checkPluginJson(rootDir, collector);
  checkLicense(rootDir, collector);
  checkSkillAndLinks(rootDir, collector);
  checkGitignore(rootDir, collector);
  checkUpstreamLeaks(rootDir, collector);
  checkPortalManifests(rootDir, collector);

  const ok =
    collector.errors.length === 0 && (!strict || collector.warnings.length === 0);

  return {
    ok,
    strict,
    root: rootDir,
    errors: collector.errors,
    warnings: collector.warnings,
    checks: collector.checks,
  };
}

function formatReport(report) {
  const lines = [];
  const status = report.ok ? "PASS" : "FAIL";
  lines.push(
    `validate-pkg: ${status} (${report.errors.length} error(s), ${report.warnings.length} warning(s))`
  );
  for (const err of report.errors) {
    lines.push(`  ERROR [${err.check}] ${err.file}: ${err.message}`);
  }
  for (const warn of report.warnings) {
    lines.push(`  WARN  [${warn.check}] ${warn.file}: ${warn.message}`);
  }
  return lines.join("\n");
}

function parseCliArgs(argv) {
  const opts = { root: DEFAULT_ROOT, strict: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") {
      const value = argv[i + 1];
      if (!value || value.startsWith("-")) {
        return { error: "missing value for --root" };
      }
      opts.root = value;
      i++;
    } else if (arg === "--strict") {
      opts.strict = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else {
      return { error: `unknown argument: ${arg}` };
    }
  }
  return opts;
}

function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.error) {
    process.stderr.write(`validate-pkg: ${opts.error}\n`);
    return 2;
  }

  const report = validateRepo(opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatReport(report)}\n`);
  }
  return report.ok ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  FORBIDDEN_LIFECYCLE_SCRIPTS,
  REQUIRED_GITIGNORE_RULES,
  SCAN_TARGETS,
  SCAN_EXCLUDES,
  FORBIDDEN_PATTERNS,
  parseFrontmatter,
  extractRelativeLinks,
  validateRepo,
  formatReport,
  parseCliArgs,
  main,
};
