#!/usr/bin/env node
/**
 * [INPUT]: depends on node:child_process, node:fs, node:os, node:path, node:readline/promises, and lib/catalog.js; reads package.json, skill/, skills/, tools/, templates/, mcp/, and .claude-plugin/plugin.json from package root
 * [OUTPUT]: routes placementkit CLI commands (interactive picker, list, agents, find, show, prompt, add, install, mcp, doctor, portals, validate, help, version); exports installSkill, scaffoldWorkspace, copyDirRecursive, printMcpConfig, and runDoctor
 * [POS]: npm bin entrypoint (`npx placementkit`) owning scope checks, exclusive modular skill installs, full-bundle installs, MCP stdio launching, diagnostics, and delegated tool commands
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline/promises");

const PKG_ROOT = path.join(__dirname, "..");
const WORKSPACE_FILES = ["profile.md", "applications.md", "applications.csv", "search-queries.md", "watchlist.json"];
const WORKSPACE_DIRS = [
  "cv", "cover-letters", "templates/cv", "templates/cover-letters",
  "documents/cv", "documents/linkedin", "documents/diplomas", "documents/references",
  "documents/projects", "documents/postings", "documents/applications",
  "company-research", "upskill", "internships", "email-sync", "reports", "portals",
];
const STARTER_DOCS = [
  ["templates/docs/documents-readme.md", "documents/README.md"],
  ["templates/docs/cv/main.tex", "cv/main.tex"],
  ["templates/docs/cover-letter/cover.tex", "cover-letters/cover.tex"],
];

let cachedCatalog = null;
function loadCatalog() {
  if (!cachedCatalog) cachedCatalog = require(path.join(PKG_ROOT, "lib", "catalog.js"));
  return cachedCatalog;
}

function isInteractive() {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

function getLegacyTargets(home = os.homedir()) {
  return [
    { name: "Claude Code", dir: path.join(home, ".claude", "skills", "placementkit") },
    { name: "Codex", dir: path.join(home, ".codex", "skills", "placementkit") },
    { name: "OpenCode", dir: path.join(home, ".config", "opencode", "skills", "placementkit") },
  ];
}

function readPackageVersion(pkgRoot = PKG_ROOT) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8"));
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function copyDirRecursive(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (entry.isDirectory()) copyDirRecursive(src, dest);
    else if (entry.isFile()) fs.copyFileSync(src, dest);
  }
}

function installSkill(targetDir, pkgRoot = PKG_ROOT) {
  fs.mkdirSync(targetDir, { recursive: true });
  copyDirRecursive(path.join(pkgRoot, "skill"), targetDir);
  for (const [srcRel, destRel] of [["tools", "tools"], ["templates/docs", "templates"], ["mcp", "mcp"]]) {
    const src = path.join(pkgRoot, srcRel);
    if (fs.existsSync(src)) copyDirRecursive(src, path.join(targetDir, destRel));
  }
  const pluginSrc = path.join(pkgRoot, ".claude-plugin", "plugin.json");
  if (fs.existsSync(pluginSrc) && fs.statSync(pluginSrc).isFile()) {
    fs.copyFileSync(pluginSrc, path.join(targetDir, "plugin.json"));
  }
}

function scaffoldWorkspace(cwd, pkgRoot = PKG_ROOT) {
  const work = path.join(cwd, "job-search");
  fs.mkdirSync(work, { recursive: true });
  const created = [];
  for (const f of WORKSPACE_FILES) {
    const src = path.join(pkgRoot, "templates", f);
    const dest = path.join(work, f);
    if (fs.existsSync(src) && !fs.existsSync(dest)) {
      fs.copyFileSync(src, dest);
      created.push(dest);
    }
  }
  for (const rel of WORKSPACE_DIRS) fs.mkdirSync(path.join(work, rel), { recursive: true });
  for (const [srcRel, destRel] of STARTER_DOCS) {
    const src = path.join(pkgRoot, srcRel);
    const dest = path.join(work, destRel);
    if (fs.existsSync(src) && !fs.existsSync(dest)) {
      fs.copyFileSync(src, dest);
      created.push(dest);
    }
  }
  return created;
}

function resolveMcpServerPath(agentName, opts = {}) {
  const home = opts.home || os.homedir();
  const pkgRoot = opts.pkgRoot || PKG_ROOT;
  const targets = opts.targets || getLegacyTargets(home);
  if (opts.serverPath) return path.resolve(opts.serverPath);

  const preferred = targets.find((t) => t.name === agentName);
  if (preferred) {
    const installed = path.join(preferred.dir, "mcp", "server.js");
    if (fs.existsSync(installed) || fs.existsSync(path.dirname(path.dirname(preferred.dir)))) {
      return installed;
    }
  }
  for (const t of targets) {
    const installed = path.join(t.dir, "mcp", "server.js");
    if (fs.existsSync(installed)) return installed;
  }
  return path.join(pkgRoot, "mcp", "server.js");
}

function printMcpConfig(opts = {}) {
  const claudeServer = resolveMcpServerPath("Claude Code", opts);
  const codexServer = resolveMcpServerPath("Codex", opts);
  const opencodeServer = resolveMcpServerPath("OpenCode", opts);
  const output = [
    "# MCP server config (ready to paste)",
    "",
    "## Claude Code (~/.claude.json or .mcp.json)",
    JSON.stringify({ mcpServers: { placementkit: { command: "node", args: [claudeServer] } } }, null, 2),
    "",
    "## Codex (~/.codex/config.toml)",
    `[mcp_servers.placementkit]\ncommand = "node"\nargs = [${JSON.stringify(codexServer)}]`,
    "",
    "## OpenCode (opencode.json or ~/.config/opencode/opencode.json)",
    JSON.stringify({ mcp: { placementkit: { type: "local", command: ["node", opencodeServer], enabled: true } } }, null, 2),
  ].join("\n");
  if (opts.silent !== true) console.log(output);
  return output;
}

function probeBinary(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"] });
  if (res.error) return { available: false, version: null };
  const raw = `${res.stdout || ""}\n${res.stderr || ""}`.trim();
  const firstLine = raw.split(/\r?\n/).find((line) => line.trim()) || null;
  return { available: true, version: firstLine };
}

function runDoctor(opts = {}) {
  const home = opts.home || os.homedir();
  const cwd = opts.cwd || process.cwd();
  const pkgRoot = opts.pkgRoot || PKG_ROOT;
  const probe = opts.probe || probeBinary;
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  const workDir = path.join(cwd, "job-search");
  const trackedFiles = [
    "profile.md", "applications.csv", "applications.md",
    "search-queries.md", "watchlist.json", "seen-jobs.json", "salary-data.json",
  ];
  return {
    node: { version: process.version, ok: Number.isFinite(nodeMajor) && nodeMajor >= 18 },
    poppler: { pdftotext: probe("pdftotext", ["-v"]), pdfinfo: probe("pdfinfo", ["-v"]) },
    tex: {
      lualatex: probe("lualatex", ["--version"]),
      xelatex: probe("xelatex", ["--version"]),
      pdflatex: probe("pdflatex", ["--version"]),
    },
    bun: probe("bun", ["--version"]),
    agents: getLegacyTargets(home).map((t) => {
      const parent = path.dirname(path.dirname(t.dir));
      return {
        name: t.name,
        parentDir: parent,
        installDir: t.dir,
        detected: fs.existsSync(parent),
        skillInstalled: fs.existsSync(path.join(t.dir, "SKILL.md")),
        mcpInstalled: fs.existsSync(path.join(t.dir, "mcp", "server.js")),
      };
    }),
    workspace: {
      dir: workDir,
      exists: fs.existsSync(workDir),
      files: Object.fromEntries(trackedFiles.map((file) => [file, fs.existsSync(path.join(workDir, file))])),
      portalsDir: fs.existsSync(path.join(workDir, "portals")),
      documentsDir: fs.existsSync(path.join(workDir, "documents")),
    },
    bundledMcp: fs.existsSync(path.join(pkgRoot, "mcp", "server.js")),
  };
}

function formatBinaryStatus(info, optional) {
  if (info.available) return info.version ? `ok (${info.version})` : "ok";
  return optional ? "missing (optional)" : "missing";
}

function printDoctorReport(report) {
  const lines = [
    "placementkit doctor",
    "",
    `Node.js: ${report.node.version} (${report.node.ok ? "ok" : "requires >=18"})`,
    `Bundled MCP server: ${report.bundledMcp ? "present" : "missing"}`,
    "",
    "Optional tools:",
    `  pdftotext (Poppler): ${formatBinaryStatus(report.poppler.pdftotext, true)}`,
    `  pdfinfo (Poppler):   ${formatBinaryStatus(report.poppler.pdfinfo, true)}`,
    `  lualatex (TeX):      ${formatBinaryStatus(report.tex.lualatex, true)}`,
    `  xelatex (TeX):       ${formatBinaryStatus(report.tex.xelatex, true)}`,
    `  pdflatex (TeX):      ${formatBinaryStatus(report.tex.pdflatex, true)}`,
    `  bun (portal CLIs):   ${formatBinaryStatus(report.bun, true)}`,
    "",
    "Agent directories:",
  ];
  for (const agent of report.agents) {
    if (!agent.detected) {
      lines.push(`  ${agent.name}: not detected (${agent.parentDir})`);
    } else {
      lines.push(`  ${agent.name}: detected (${agent.skillInstalled ? "skill ok" : "skill missing"}, ${agent.mcpInstalled ? "mcp ok" : "mcp missing"}) -> ${agent.installDir}`);
    }
  }
  lines.push("", `Workspace (${report.workspace.dir}): ${report.workspace.exists ? "present" : "missing"}`);
  for (const [name, exists] of Object.entries(report.workspace.files)) {
    lines.push(`  ${name}: ${exists ? "present" : "missing"}`);
  }
  lines.push(`  documents/: ${report.workspace.documentsDir ? "present" : "missing"}`);
  lines.push(`  portals/: ${report.workspace.portalsDir ? "present" : "missing"}`);
  console.log(lines.join("\n"));
}

const renderSkills = (rows) => rows.map(({ name, description }) => `  ${name} — ${description}`).join("\n");

function showTargets(targets, visible = targets) {
  for (const target of visible) {
    const suffix = target.globalSkillsDir ? "" : " · project only";
    console.log(`  ${targets.indexOf(target) + 1}. ${target.name} (${target.id})${suffix}`);
  }
}

function resolveSelection(value, catalog) {
  if (value === "full") return [...catalog.skills.keys()];
  const kit = catalog.kits.find(({ name }) => name === value);
  if (kit) return [...kit.skills];
  if (catalog.skills.has(value)) return [value];
  throw new Error(`Unknown skill or kit: ${value}. Run placementkit list.`);
}

function printHelp() {
  console.log([
    `placementkit v${readPackageVersion(PKG_ROOT)} — 11 modular skills in 3 field kits + full MCP toolkit`,
    "",
    "Usage:",
    "  placementkit                                          Pick a skill or kit interactively (TTY)",
    "  placementkit list                                     List field kits, modular skills, and full bundle",
    "  placementkit agents [words]                           List or search 33 agent targets and IDs",
    "  placementkit find <words>                             Search skill names and descriptions",
    "  placementkit show <skill-or-kit>                      Show starter prompts (supports 'full')",
    "  placementkit prompt <skill>                           Print full skill instructions without frontmatter",
    "  placementkit add <skill-or-kit> --agent <id[,id...]> [--dry-run | --yes]",
    "  placementkit install [--print-mcp-config]             Install full bundle + tools + MCP into detected agents",
    "  placementkit mcp                                      Start the local stdio MCP server (no stdout banner)",
    "  placementkit doctor                                   Check Node.js, Poppler, TeX, Bun, agents, and job-search/",
    "  placementkit internships [args...]                    Run tools/ats-search.js CLI (public ATS & feed discovery)",
    "  placementkit portals [args...]                        Run tools/portal-manager.js CLI",
    "  placementkit validate [args...]                       Run tools/validate-pkg.js CLI",
    "  placementkit --help | -h | help                       Show this help",
    "  placementkit --version | -v | version                 Print package version",
    "",
    "Add writes to the current project only. Preview with --dry-run, or approve with --yes.",
    "For a global modular install, run placementkit interactively in a terminal.",
    "Try: placementkit add discover --agent codex,cursor --dry-run",
    "Nothing is written by list, agents, find, show, prompt, help, or opening the picker.",
  ].join("\n"));
}

function cmdList() {
  const catalog = loadCatalog();
  const kitLines = catalog.kits.map((kit) => `  ${kit.name} — ${kit.task}\n    ${kit.skills.join(", ")}`);
  console.log(`Field kits (${catalog.kits.length})\n${kitLines.join("\n")}`);
  console.log(`\nModular skills (${catalog.skills.size})\n${renderSkills([...catalog.skills.values()])}`);
  console.log("\nFull bundle: placementkit install (installs placementkit skill, tools, templates, MCP server, and plugin manifest into detected Claude Code, Codex, and OpenCode dirs)");
}

function cmdAgents(rest) {
  if (rest.some((w) => w.startsWith("-"))) throw new Error("Invalid agents arguments. Run placementkit --help.");
  const catalog = loadCatalog();
  const targets = catalog.getTargets();
  const query = rest.join(" ").trim();
  const visible = query ? catalog.matchTargets(query, targets) : targets;
  console.log(`Agent targets (${visible.length})`);
  showTargets(targets, visible);
  if (!visible.length) console.log("No matches. Use universal for .agents/skills or placementkit prompt <skill> for chat.");
}

function cmdFind(rest) {
  if (!rest.length || rest.some((w) => w.startsWith("-"))) {
    throw new Error("Enter search words: placementkit find resume");
  }
  const matches = loadCatalog().findSkills(rest.join(" "));
  console.log(matches.length ? renderSkills(matches) : "No matching skills.");
}

function cmdShow(rest) {
  if (rest.length !== 1) throw new Error("Specify one skill or kit: placementkit show discover");
  const catalog = loadCatalog();
  const rows = resolveSelection(rest[0], catalog).map((name) => catalog.skills.get(name));
  console.log("Try one prompt at a time in your agent chat after installing the skill.\n");
  console.log(rows.map(({ name, prompt }) => `${name}\n${prompt}`).join("\n\n"));
}

function cmdPrompt(rest) {
  if (rest.length !== 1) throw new Error("Choose one skill: placementkit prompt pk-setup");
  const skill = loadCatalog().skills.get(rest[0]);
  if (!skill) throw new Error("Choose one skill. Run placementkit list to see the IDs.");
  console.log(skill.body);
}

function parseAddArgs(args, catalog) {
  const [name, ...flags] = args;
  let agent = null;
  let yes = false;
  let dryRun = false;
  if (!name || name.startsWith("-")) {
    throw new Error("Specify a skill or kit: placementkit add discover --agent codex");
  }
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (flag === "--yes" && !yes && !dryRun) yes = true;
    else if (flag === "--dry-run" && !dryRun && !yes) dryRun = true;
    else if ((flag === "--agent" || flag === "-a") && agent === null && flags[i + 1] && !flags[i + 1].startsWith("-")) {
      agent = flags[++i];
    } else throw new Error("Invalid add arguments. Run placementkit --help.");
  }
  return { names: resolveSelection(name, catalog), agent, yes, dryRun };
}

function pathInfo(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

function inside(base, target) {
  const part = path.relative(base, target);
  return Boolean(part && !path.isAbsolute(part) && part !== ".." && !part.startsWith(`..${path.sep}`));
}

function scopedRoot(scope) {
  const home = os.homedir();
  if (!path.isAbsolute(home)) throw new Error("Could not identify an absolute home directory.");
  const homeRoot = fs.realpathSync(home);
  if (scope === "global" && !fs.lstatSync(home).isDirectory()) {
    throw new Error("Refusing a non-directory or linked home path.");
  }
  const base = fs.realpathSync(scope === "global" ? homeRoot : process.cwd());
  if (base === path.parse(base).root || (scope === "project" && base === homeRoot)) {
    throw new Error("Open a project folder first. Refusing to install in your home directory or a drive root.");
  }
  return { base, homeRoot: path.resolve(home) };
}

function safeDirectory(base, folder, create = false, scopeLabel = "project") {
  if (!fs.lstatSync(base).isDirectory() || fs.realpathSync(base) !== base) {
    throw new Error("The install root changed while placementkit was running.");
  }
  const full = path.resolve(base, folder);
  if (!inside(base, full)) throw new Error("Invalid skills directory.");
  let prefix = base;
  for (const part of path.relative(base, full).split(path.sep)) {
    prefix = path.resolve(prefix, part);
    let entry = pathInfo(prefix);
    if (!entry && create) {
      try { fs.mkdirSync(prefix); } catch (error) { if (error.code !== "EEXIST") throw error; }
      entry = fs.lstatSync(prefix);
    }
    if (entry && !entry.isDirectory()) {
      throw new Error(`Refusing to follow or replace a non-directory ${scopeLabel} path: ${path.relative(base, prefix)}`);
    }
  }
  return full;
}

function isSafeFolderSegments(folder) {
  return !folder.split(/[\\/]/).some((part) =>
    !part || part === "." || part === ".." || /[<>:"|?*\x00-\x1f]/.test(part) ||
    (process.platform === "win32" && (/[ .]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))
  );
}

function planCopy(targets, names, scope) {
  const { base, homeRoot } = scopedRoot(scope);
  const dirs = new Map();
  for (const target of targets) {
    let folder = target.projectSkillsDir;
    if (scope === "global") {
      if (!target.globalSkillsDir) throw new Error(`${target.name} is project only.`);
      if (!path.isAbsolute(target.globalSkillsDir) || !inside(homeRoot, target.globalSkillsDir)) {
        throw new Error(`${target.name} has a skills path outside your home directory. Nothing was copied.`);
      }
      folder = path.relative(homeRoot, target.globalSkillsDir);
    } else if (!folder || path.isAbsolute(folder)) {
      throw new Error(`Invalid project skills directory for ${target.name}.`);
    }
    if (!isSafeFolderSegments(folder)) throw new Error(`Invalid skills directory for ${target.name}.`);
    const dir = safeDirectory(base, folder, false, scope);
    const key = process.platform === "win32" ? dir.toLowerCase() : dir;
    if (!dirs.has(key)) dirs.set(key, { dir, names, targets: [] });
    dirs.get(key).targets.push(target.name);
  }
  return { base, entries: [...dirs.values()], scope, names };
}

function checkDestinations(plan) {
  const folders = new Set(plan.entries.map((e) => e.dir));
  // Avoid duplicating a skill already installed in the shared .agents/skills directory.
  folders.add(path.resolve(plan.base, ".agents", "skills"));
  for (const folder of folders) {
    const dir = safeDirectory(plan.base, folder, false, plan.scope);
    for (const name of plan.names) {
      if (pathInfo(path.join(dir, name))) throw new Error(`Existing skill left unchanged: ${path.join(dir, name)}`);
    }
  }
}

function combineSignals(sigA, sigB) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  const cleanup = () => {
    sigA.removeEventListener("abort", onAbort);
    sigB.removeEventListener("abort", onAbort);
  };
  if (sigA.aborted || sigB.aborted) controller.abort();
  else {
    sigA.addEventListener("abort", onAbort, { once: true });
    sigB.addEventListener("abort", onAbort, { once: true });
  }
  return { signal: controller.signal, cleanup };
}

async function withPrompt(callback, signal) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const stop = new AbortController();
  rl.once("SIGINT", () => stop.abort());
  rl.once("close", () => stop.abort());
  const combined = combineSignals(signal, stop.signal);
  try {
    return await callback(rl, combined.signal);
  } finally {
    combined.cleanup();
    rl.close();
  }
}

async function addSkills({ names, targets, scope = "project", yes = false, dryRun = false }, signal, rl) {
  const catalog = loadCatalog();
  const plan = planCopy(targets, names, scope);
  checkDestinations(plan);

  console.log(`${scope === "global" ? "Global (home)" : "Project"}: ${plan.base}`);
  for (const entry of plan.entries) {
    console.log(`Agents: ${entry.targets.join(", ")}\nCopy to: ${entry.dir}`);
    if (entry.targets.length > 1) console.log("Shared skills folder; one copy per skill.");
    for (const name of entry.names) console.log(`  ${path.join(entry.dir, name, "SKILL.md")}`);
  }
  if (scope === "project") console.log(`Workspace: ${path.join(plan.base, "job-search")} (scaffold missing files only)`);
  if (dryRun) {
    console.log("Dry run. No files were changed.");
    return;
  }

  if (!yes) {
    if (!isInteractive()) {
      throw new Error("No files were changed. Review the selection and rerun with --yes to approve.");
    }
    const keyword = scope === "global" ? "install global" : "install";
    const ask = async (prompt, sig) =>
      (await prompt.question(`Type ${keyword} to approve, or press Enter to cancel: `, { signal: sig })).trim() === keyword;
    if (!(rl ? await ask(rl, signal) : await withPrompt(ask, signal))) {
      console.log("Cancelled. No files were changed.");
      return;
    }
  } else if (scope === "global") {
    throw new Error("Global installs require interactive approval.");
  }

  if (signal && signal.aborted) return;
  checkDestinations(plan);
  for (const entry of plan.entries) {
    safeDirectory(plan.base, entry.dir, true, scope);
    for (const name of entry.names) {
      const dest = path.join(entry.dir, name);
      fs.mkdirSync(dest);
      safeDirectory(plan.base, dest, false, scope);
      const file = path.join(dest, "SKILL.md");
      fs.writeFileSync(file, fs.readFileSync(path.join(PKG_ROOT, "skills", name, "SKILL.md")), { flag: "wx" });
      console.log(`Copied ${name} -> ${file}`);
    }
  }

  if (scope === "project") {
    for (const dest of scaffoldWorkspace(plan.base, PKG_ROOT)) console.log(`created ${dest}`);
  } else {
    console.log("Run placementkit install inside a project folder when you want to scaffold job-search/.");
  }
  console.log(`Try this in chat: ${catalog.skills.get(names[0]).prompt}`);
  console.log("Open a new session in the selected agent or CLI to use the skills.");
}

async function chooseTargets(rl, signal, catalog) {
  const targets = catalog.getTargets();
  console.log(`\nChoose by number or agent ID. Separate multiple choices with commas.\nType ? to see all ${targets.length} targets or /word to search.`);
  showTargets(targets, targets.slice(0, catalog.quickPicks.length));
  while (true) {
    const input = (await rl.question("Agents (Enter to cancel): ", { signal })).trim();
    if (!input) return null;
    if (input === "?") { showTargets(targets); continue; }
    if (input.startsWith("/")) {
      const matches = catalog.matchTargets(input.slice(1), targets);
      if (matches.length) showTargets(targets, matches);
      else console.log("No matching agents. Try universal for .agents/skills or placementkit prompt <skill>.");
      continue;
    }
    try { return catalog.selectTargets(input, targets); } catch (error) {
      console.log(`${error.message} Use listed numbers, IDs, or aliases; no wildcards.`);
    }
  }
}

async function chooseScope(rl, signal) {
  while (true) {
    const choice = (await rl.question("Scope (Enter = project, global = home, q = cancel): ", { signal })).trim().toLowerCase();
    if (!choice || choice === "project") return "project";
    if (choice === "global") return "global";
    if (choice === "q") return null;
  }
}

async function runPicker(signal) {
  const catalog = loadCatalog();
  console.log(`placementkit v${catalog.version} — Choose a skill or field kit\n`);
  catalog.kits.forEach((kit, i) => console.log(`  ${i + 1}. ${kit.name} — ${kit.task}`));
  console.log(`  full — All ${catalog.skills.size} modular skills across discover, apply, and track`);
  console.log("\nType a kit number, kit name, full, or skill name. Type ? to list skills or /word to search.");

  await withPrompt(async (rl, innerSignal) => {
    let names = null;
    while (!names) {
      const input = (await rl.question("Skill or kit (Enter to exit): ", { signal: innerSignal })).trim();
      if (!input) return;
      if (input === "?" || input.startsWith("/")) {
        const query = input.slice(1).trim();
        const rows = query ? catalog.findSkills(query) : [...catalog.skills.values()];
        console.log(rows.length ? renderSkills(rows) : "No matching skills.");
        continue;
      }
      const pick = /^[1-9]\d*$/.test(input)
        ? (catalog.kits[Number(input) - 1] && catalog.kits[Number(input) - 1].name) || input
        : input;
      try { names = resolveSelection(pick, catalog); } catch (error) { console.log(error.message); }
    }
    const targets = await chooseTargets(rl, innerSignal, catalog);
    if (!targets) { console.log("Cancelled."); return; }
    const scope = await chooseScope(rl, innerSignal);
    if (!scope) { console.log("Cancelled."); return; }
    await addSkills({ names, targets, scope }, innerSignal, rl);
  }, signal);
}

function runInstall(flags, opts = {}) {
  const home = opts.home || os.homedir();
  const cwd = opts.cwd || process.cwd();
  const pkgRoot = opts.pkgRoot || PKG_ROOT;
  const targets = getLegacyTargets(home);
  for (const flag of flags) {
    if (flag !== "--print-mcp-config") {
      console.error(`unknown option for install: ${flag}`);
      return 1;
    }
  }
  let installed = 0;
  for (const t of targets) {
    if (!fs.existsSync(path.dirname(path.dirname(t.dir)))) continue;
    installSkill(t.dir, pkgRoot);
    console.log(`installed for ${t.name}: ${t.dir}`);
    installed++;
  }
  for (const dest of scaffoldWorkspace(cwd, pkgRoot)) console.log(`created ${dest}`);
  if (!installed) {
    console.log("no agent folder found (~/.claude, ~/.codex, ~/.config/opencode). skill files are in skill/, tools/, and templates/.");
  }
  console.log("keep job-search/ private (do not commit personal data to a public repo).");
  console.log("done. fill job-search/profile.md, then ask your agent to run setup or find matching jobs.");
  if (flags.includes("--print-mcp-config")) {
    console.log("");
    printMcpConfig({ home, pkgRoot, targets });
  }
  return 0;
}

function runDelegatedTool(relPath, args, label) {
  const scriptPath = path.join(PKG_ROOT, relPath);
  if (!fs.existsSync(scriptPath)) {
    console.error(`${label} is unavailable (${relPath} not found).`);
    process.exitCode = 1;
    return;
  }
  const res = spawnSync(process.execPath, [scriptPath, ...args], { stdio: "inherit", cwd: process.cwd() });
  if (res.error) {
    console.error(`failed to run ${label}: ${res.error.message}`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = typeof res.status === "number" ? res.status : 1;
}

function runMcpServer() {
  const serverPath = path.join(PKG_ROOT, "mcp", "server.js");
  if (!fs.existsSync(serverPath)) {
    console.error("MCP server is unavailable (mcp/server.js not found).");
    process.exitCode = 1;
    return;
  }
  // Launch mcp/server.js directly so its own stdio loop runs with zero stdout noise.
  const child = spawn(process.execPath, [serverPath], { stdio: "inherit", cwd: process.cwd() });
  const forwardSignal = (sig) => { if (!child.killed) child.kill(sig); };
  process.once("SIGINT", () => forwardSignal("SIGINT"));
  process.once("SIGTERM", () => forwardSignal("SIGTERM"));
  child.on("error", (err) => {
    console.error(`failed to start MCP server: ${err.message}`);
    process.exitCode = 1;
  });
  child.on("exit", (code, sig) => {
    process.exitCode = sig ? 1 : (typeof code === "number" ? code : 0);
  });
}

async function main(argv = process.argv.slice(2), signal = new AbortController().signal) {
  const [first, ...rest] = argv;
  if (first === undefined) {
    if (isInteractive()) await runPicker(signal);
    else printHelp();
    return;
  }
  if (first === "install") { process.exitCode = runInstall(rest); return; }
  if (first === "--print-mcp-config") { process.exitCode = runInstall(argv); return; }
  if (first === "--help" || first === "-h" || first === "help") { printHelp(); return; }
  if (first === "--version" || first === "-v" || first === "version") {
    console.log(readPackageVersion(PKG_ROOT));
    return;
  }
  if (first.startsWith("-")) {
    console.error(`unknown option: ${first}`);
    printHelp();
    process.exitCode = 1;
    return;
  }
  if (first === "list" && !rest.length) { cmdList(); return; }
  if (first === "agents") { cmdAgents(rest); return; }
  if (first === "find") { cmdFind(rest); return; }
  if (first === "show") { cmdShow(rest); return; }
  if (first === "prompt") { cmdPrompt(rest); return; }
  if (first === "add") {
    const catalog = loadCatalog();
    const { names, agent, yes, dryRun } = parseAddArgs(rest, catalog);
    if (!agent) throw new Error("Choose valid IDs with --agent. Run placementkit agents for the list.");
    const targets = catalog.selectTargets(agent, catalog.getTargets());
    await addSkills({ names, targets, yes, dryRun }, signal);
    return;
  }
  if (first === "mcp") { runMcpServer(); return; }
  if (first === "doctor") {
    const report = runDoctor();
    printDoctorReport(report);
    if (!report.node.ok) process.exitCode = 1;
    return;
  }
  if (first === "internships") { runDelegatedTool(path.join("tools", "ats-search.js"), rest, "internships"); return; }
  if (first === "portals") { runDelegatedTool(path.join("tools", "portal-manager.js"), rest, "portals"); return; }
  if (first === "validate") { runDelegatedTool(path.join("tools", "validate-pkg.js"), rest, "validate"); return; }

  console.error(`unknown command: ${first}`);
  printHelp();
  process.exitCode = 1;
}

if (require.main === module) {
  const controller = new AbortController();
  const onSigint = () => controller.abort();
  const isMcp = process.argv[2] === "mcp";
  if (!isMcp) process.on("SIGINT", onSigint);
  main(process.argv.slice(2), controller.signal)
    .catch((error) => {
      if (controller.signal.aborted || error.code === "ERR_USE_AFTER_CLOSE" || error.code === "ABORT_ERR") {
        console.log("Cancelled. Check the project if copying had already begun.");
        process.exitCode = 130;
      } else {
        console.error(`placementkit: ${error.message}`);
        process.exitCode = 1;
      }
    })
    .finally(() => {
      if (!isMcp) process.off("SIGINT", onSigint);
    });
}

module.exports = { installSkill, scaffoldWorkspace, copyDirRecursive, printMcpConfig, runDoctor };
