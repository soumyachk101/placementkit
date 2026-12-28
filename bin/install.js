#!/usr/bin/env node
/**
 * [INPUT]: depends on node:child_process, node:fs, node:os, node:path; reads package.json, skill/, tools/, templates/, mcp/, and .claude-plugin/plugin.json from package root
 * [OUTPUT]: routes placementkit CLI commands (install, mcp, doctor, portals, validate, help, version); exports installSkill, scaffoldWorkspace, copyDirRecursive, printMcpConfig, and runDoctor
 * [POS]: npm bin entrypoint (`npx placementkit`) for multi-agent skill installation, MCP stdio launching, diagnostics, and delegated tool commands
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PKG_ROOT = path.join(__dirname, "..");

const WORKSPACE_FILES = [
  "profile.md",
  "applications.md",
  "applications.csv",
  "search-queries.md",
];

const WORKSPACE_DIRS = [
  "documents/cv",
  "documents/linkedin",
  "documents/diplomas",
  "documents/references",
  "documents/projects",
  "documents/postings",
  "documents/applications",
  "company-research",
  "upskill",
  "reports",
  "portals",
];

function getTargets(home = os.homedir()) {
  return [
    { name: "Claude Code", dir: path.join(home, ".claude", "skills", "placementkit") },
    { name: "Codex", dir: path.join(home, ".codex", "skills", "placementkit") },
    { name: "OpenCode", dir: path.join(home, ".config", "opencode", "skills", "placementkit") },
  ];
}

function readPackageVersion(pkgRoot = PKG_ROOT) {
  const pkgPath = path.join(pkgRoot, "package.json");
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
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
    if (entry.isDirectory()) {
      copyDirRecursive(src, dest);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dest);
    }
  }
}

function installSkill(targetDir, pkgRoot = PKG_ROOT) {
  fs.mkdirSync(targetDir, { recursive: true });
  const skillSrc = path.join(pkgRoot, "skill");
  copyDirRecursive(skillSrc, targetDir);

  const toolsSrc = path.join(pkgRoot, "tools");
  if (fs.existsSync(toolsSrc)) {
    copyDirRecursive(toolsSrc, path.join(targetDir, "tools"));
  }

  const docsTplSrc = path.join(pkgRoot, "templates", "docs");
  if (fs.existsSync(docsTplSrc)) {
    copyDirRecursive(docsTplSrc, path.join(targetDir, "templates"));
  }

  const mcpSrc = path.join(pkgRoot, "mcp");
  if (fs.existsSync(mcpSrc)) {
    copyDirRecursive(mcpSrc, path.join(targetDir, "mcp"));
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

  for (const rel of WORKSPACE_DIRS) {
    fs.mkdirSync(path.join(work, rel), { recursive: true });
  }

  const docsReadmeSrc = path.join(pkgRoot, "templates", "docs", "documents-readme.md");
  const docsReadmeDest = path.join(work, "documents", "README.md");
  if (fs.existsSync(docsReadmeSrc) && !fs.existsSync(docsReadmeDest)) {
    fs.copyFileSync(docsReadmeSrc, docsReadmeDest);
    created.push(docsReadmeDest);
  }

  return created;
}

function resolveMcpServerPath(agentName, opts = {}) {
  const home = opts.home || os.homedir();
  const pkgRoot = opts.pkgRoot || PKG_ROOT;
  const targets = opts.targets || getTargets(home);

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

  const claudeJson = JSON.stringify(
    {
      mcpServers: {
        placementkit: {
          command: "node",
          args: [claudeServer],
        },
      },
    },
    null,
    2
  );

  const codexToml = [
    "[mcp_servers.placementkit]",
    'command = "node"',
    `args = [${JSON.stringify(codexServer)}]`,
  ].join("\n");

  const opencodeJson = JSON.stringify(
    {
      mcp: {
        placementkit: {
          type: "local",
          command: ["node", opencodeServer],
          enabled: true,
        },
      },
    },
    null,
    2
  );

  const output = [
    "# MCP server config (ready to paste)",
    "",
    "## Claude Code (~/.claude.json or .mcp.json)",
    claudeJson,
    "",
    "## Codex (~/.codex/config.toml)",
    codexToml,
    "",
    "## OpenCode (opencode.json or ~/.config/opencode/opencode.json)",
    opencodeJson,
  ].join("\n");

  if (opts.silent !== true) {
    console.log(output);
  }
  return output;
}

function probeBinary(cmd, args) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: 5000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error) {
    return { available: false, version: null };
  }
  const raw = `${res.stdout || ""}\n${res.stderr || ""}`.trim();
  const firstLine = raw.split(/\r?\n/).find((line) => line.trim()) || null;
  return { available: true, version: firstLine };
}

function runDoctor(opts = {}) {
  const home = opts.home || os.homedir();
  const cwd = opts.cwd || process.cwd();
  const pkgRoot = opts.pkgRoot || PKG_ROOT;
  const probe = opts.probe || probeBinary;
  const targets = getTargets(home);

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  const nodeInfo = {
    version: process.version,
    ok: Number.isFinite(nodeMajor) && nodeMajor >= 18,
  };

  const poppler = {
    pdftotext: probe("pdftotext", ["-v"]),
    pdfinfo: probe("pdfinfo", ["-v"]),
  };

  const tex = {
    lualatex: probe("lualatex", ["--version"]),
    xelatex: probe("xelatex", ["--version"]),
    pdflatex: probe("pdflatex", ["--version"]),
  };

  const bun = probe("bun", ["--version"]);

  const agents = targets.map((t) => {
    const parent = path.dirname(path.dirname(t.dir));
    return {
      name: t.name,
      parentDir: parent,
      installDir: t.dir,
      detected: fs.existsSync(parent),
      skillInstalled: fs.existsSync(path.join(t.dir, "SKILL.md")),
      mcpInstalled: fs.existsSync(path.join(t.dir, "mcp", "server.js")),
    };
  });

  const workDir = path.join(cwd, "job-search");
  const trackedFiles = [
    "profile.md",
    "applications.csv",
    "applications.md",
    "search-queries.md",
    "seen-jobs.json",
    "salary-data.json",
  ];
  const workspace = {
    dir: workDir,
    exists: fs.existsSync(workDir),
    files: Object.fromEntries(
      trackedFiles.map((file) => [file, fs.existsSync(path.join(workDir, file))])
    ),
    portalsDir: fs.existsSync(path.join(workDir, "portals")),
    documentsDir: fs.existsSync(path.join(workDir, "documents")),
  };

  const bundledMcp = fs.existsSync(path.join(pkgRoot, "mcp", "server.js"));

  return {
    node: nodeInfo,
    poppler,
    tex,
    bun,
    agents,
    workspace,
    bundledMcp,
  };
}

function formatBinaryStatus(info, optional) {
  if (info.available) {
    return info.version ? `ok (${info.version})` : "ok";
  }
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
      const skillState = agent.skillInstalled ? "skill ok" : "skill missing";
      const mcpState = agent.mcpInstalled ? "mcp ok" : "mcp missing";
      lines.push(`  ${agent.name}: detected (${skillState}, ${mcpState}) -> ${agent.installDir}`);
    }
  }

  lines.push("");
  lines.push(`Workspace (${report.workspace.dir}): ${report.workspace.exists ? "present" : "missing"}`);
  for (const [name, exists] of Object.entries(report.workspace.files)) {
    lines.push(`  ${name}: ${exists ? "present" : "missing"}`);
  }
  lines.push(`  documents/: ${report.workspace.documentsDir ? "present" : "missing"}`);
  lines.push(`  portals/: ${report.workspace.portalsDir ? "present" : "missing"}`);

  console.log(lines.join("\n"));
}

function printHelp() {
  const version = readPackageVersion(PKG_ROOT);
  console.log(
    [
      `placementkit v${version} - AI job search skill and MCP server for students and grads`,
      "",
      "Usage:",
      "  placementkit [install] [--print-mcp-config]",
      "  placementkit mcp",
      "  placementkit doctor",
      "  placementkit portals [args...]",
      "  placementkit validate [args...]",
      "  placementkit --help | -h | help",
      "  placementkit --version | -v | version",
      "",
      "Commands:",
      "  install              Install skill, tools, templates, MCP server, and plugin manifest into detected agent dirs and scaffold job-search/",
      "  --print-mcp-config   Print ready-to-paste MCP server configs for Claude Code, Codex, and OpenCode",
      "  mcp                  Start the local stdio MCP server (no stdout banner)",
      "  doctor               Check Node.js, Poppler, TeX engines, Bun, agent dirs, and job-search/ status",
      "  portals [args...]    Run tools/portal-manager.js CLI",
      "  validate [args...]   Run tools/validate-pkg.js CLI",
    ].join("\n")
  );
}

function runInstall(flags, opts = {}) {
  const home = opts.home || os.homedir();
  const cwd = opts.cwd || process.cwd();
  const pkgRoot = opts.pkgRoot || PKG_ROOT;
  const targets = getTargets(home);

  for (const flag of flags) {
    if (flag !== "--print-mcp-config") {
      console.error(`unknown option for install: ${flag}`);
      return 1;
    }
  }

  let installed = 0;
  for (const t of targets) {
    const parent = path.dirname(path.dirname(t.dir));
    if (!fs.existsSync(parent)) continue;
    installSkill(t.dir, pkgRoot);
    console.log(`installed for ${t.name}: ${t.dir}`);
    installed++;
  }

  const created = scaffoldWorkspace(cwd, pkgRoot);
  for (const dest of created) {
    console.log(`created ${dest}`);
  }

  if (!installed) {
    console.log(
      "no agent folder found (~/.claude, ~/.codex, ~/.config/opencode). skill files are in skill/, tools/, and templates/."
    );
  }
  console.log(
    "keep job-search/ private (do not commit personal data to a public repo)."
  );
  console.log(
    "done. fill job-search/profile.md, then ask your agent to run setup or find matching jobs."
  );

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
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    stdio: "inherit",
    cwd: process.cwd(),
  });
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

  // Launch mcp/server.js directly so its own require.main === module stdio loop runs with zero stdout noise.
  const child = spawn(process.execPath, [serverPath], {
    stdio: "inherit",
    cwd: process.cwd(),
  });

  const forwardSignal = (signal) => {
    if (!child.killed) child.kill(signal);
  };
  process.once("SIGINT", () => forwardSignal("SIGINT"));
  process.once("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("error", (err) => {
    console.error(`failed to start MCP server: ${err.message}`);
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    if (signal) {
      process.exitCode = 1;
      return;
    }
    process.exitCode = typeof code === "number" ? code : 0;
  });
}

function main(argv = process.argv.slice(2)) {
  const first = argv[0];

  if (first === undefined || first === "install") {
    const flags = first === "install" ? argv.slice(1) : [];
    process.exitCode = runInstall(flags);
    return;
  }

  if (first.startsWith("-")) {
    if (first === "--help" || first === "-h") {
      printHelp();
      return;
    }
    if (first === "--version" || first === "-v") {
      console.log(readPackageVersion(PKG_ROOT));
      return;
    }
    if (first === "--print-mcp-config") {
      process.exitCode = runInstall(argv);
      return;
    }
    console.error(`unknown option: ${first}`);
    printHelp();
    process.exitCode = 1;
    return;
  }

  if (first === "help") {
    printHelp();
    return;
  }

  if (first === "version") {
    console.log(readPackageVersion(PKG_ROOT));
    return;
  }

  if (first === "mcp") {
    runMcpServer();
    return;
  }

  if (first === "doctor") {
    const report = runDoctor();
    printDoctorReport(report);
    if (!report.node.ok) process.exitCode = 1;
    return;
  }

  if (first === "portals") {
    runDelegatedTool(path.join("tools", "portal-manager.js"), argv.slice(1), "portals");
    return;
  }

  if (first === "validate") {
    runDelegatedTool(path.join("tools", "validate-pkg.js"), argv.slice(1), "validate");
    return;
  }

  console.error(`unknown command: ${first}`);
  printHelp();
  process.exitCode = 1;
}

if (require.main === module) {
  main();
}

module.exports = {
  installSkill,
  scaffoldWorkspace,
  copyDirRecursive,
  printMcpConfig,
  runDoctor,
};
