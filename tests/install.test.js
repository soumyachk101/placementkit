"use strict";

const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const INSTALLER = path.join(__dirname, "..", "bin", "install.js");
const PKG_VERSION = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")
).version;

const { installSkill, runDoctor } = require(INSTALLER);

function makeTempEnv() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pk-install-"));
  const fakeHome = path.join(tmp, "home");
  const cwd = path.join(tmp, "work");
  fs.mkdirSync(fakeHome, { recursive: true });
  fs.mkdirSync(cwd, { recursive: true });
  return {
    tmp,
    fakeHome,
    cwd,
    env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome },
  };
}

function runCli(args, opts = {}) {
  return spawnSync(process.execPath, [INSTALLER, ...args], {
    encoding: "utf8",
    ...opts,
  });
}

test("install command installs full bundle into detected agents without overwriting existing user files", () => {
  const { tmp, fakeHome, cwd, env } = makeTempEnv();
  fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".codex"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".config", "opencode"), { recursive: true });
  fs.mkdirSync(path.join(cwd, "job-search"), { recursive: true });
  fs.writeFileSync(path.join(cwd, "job-search", "profile.md"), "# MY REAL PROFILE\n");

  try {
    const out = execFileSync(process.execPath, [INSTALLER, "install"], {
      cwd,
      env,
      encoding: "utf8",
    });
    assert.match(out, /installed for Claude Code/);
    assert.match(out, /installed for Codex/);
    assert.match(out, /installed for OpenCode/);

    for (const rel of [
      ".claude/skills/placementkit/SKILL.md",
      ".codex/skills/placementkit/SKILL.md",
      ".config/opencode/skills/placementkit/SKILL.md",
      ".claude/skills/placementkit/tools/lib/fs-utils.js",
      ".claude/skills/placementkit/templates/cv/main.tex",
    ]) {
      assert.equal(fs.existsSync(path.join(fakeHome, rel)), true, `missing ${rel}`);
    }

    assert.equal(
      fs.readFileSync(path.join(cwd, "job-search", "profile.md"), "utf8"),
      "# MY REAL PROFILE\n"
    );
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "applications.md")), true);
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "watchlist.json")), true);
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "cv", "main.tex")), true);
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "cover-letters", "cover.tex")), true);
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "templates", "cv")), true);
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "templates", "cover-letters")), true);
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "internships")), true);
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "email-sync")), true);
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "documents", "applications")), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("non-TTY invocation with no args prints help without writing files", () => {
  const { tmp, fakeHome, cwd, env } = makeTempEnv();
  fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });

  try {
    const res = runCli([], { cwd, env });
    assert.equal(res.status, 0);
    assert.match(res.stdout, /Usage:/);
    assert.match(res.stdout, /placementkit list/);
    assert.match(res.stdout, /placementkit install/);
    assert.equal(fs.existsSync(path.join(cwd, "job-search")), false);
    assert.equal(fs.existsSync(path.join(fakeHome, ".claude", "skills")), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("list, agents, find, show, and prompt expose catalog discovery cleanly", () => {
  const listOut = execFileSync(process.execPath, [INSTALLER, "list"], { encoding: "utf8" });
  assert.match(listOut, /Field kits \(3\)/);
  for (const kit of ["discover", "apply", "track"]) {
    assert.match(listOut, new RegExp(`\\b${kit}\\b`));
  }
  assert.match(listOut, /Modular skills \(11\)/);
  for (const skill of [
    "pk-setup",
    "pk-scrape",
    "pk-internships",
    "pk-rank",
    "pk-safety",
    "pk-apply",
    "pk-salary",
    "pk-interview",
    "pk-outcome",
    "pk-upskill",
    "pk-sync",
  ]) {
    assert.match(listOut, new RegExp(`\\b${skill}\\b`));
  }
  assert.match(listOut, /placementkit install/);

  const agentsOut = execFileSync(process.execPath, [INSTALLER, "agents"], { encoding: "utf8" });
  assert.match(agentsOut, /Agent targets \(33\)/);
  assert.match(agentsOut, /1\. Claude Code \(claude-code\)/);
  assert.match(agentsOut, /Devin \(devin\) · project only/);
  assert.match(agentsOut, /Replit \(replit\) · project only/);
  assert.match(agentsOut, /Universal \(universal\)/);

  const filteredAgents = execFileSync(process.execPath, [INSTALLER, "agents", "copilot"], {
    encoding: "utf8",
  });
  assert.match(filteredAgents, /Agent targets \(1\)/);
  assert.match(filteredAgents, /GitHub Copilot \(github-copilot\)/);

  const noAgents = execFileSync(process.execPath, [INSTALLER, "agents", "zzzz-nonexistent"], {
    encoding: "utf8",
  });
  assert.match(noAgents, /Agent targets \(0\)/);
  assert.match(noAgents, /universal/);

  const findOut = execFileSync(process.execPath, [INSTALLER, "find", "resume"], {
    encoding: "utf8",
  });
  assert.match(findOut, /pk-apply/);
  const findEmpty = runCli(["find"]);
  assert.equal(findEmpty.status, 1);

  const showKit = execFileSync(process.execPath, [INSTALLER, "show", "discover"], {
    encoding: "utf8",
  });
  assert.match(showKit, /pk-setup\nUse pk-setup\./);
  assert.match(showKit, /pk-safety\nUse pk-safety\./);

  const showFull = execFileSync(process.execPath, [INSTALLER, "show", "full"], {
    encoding: "utf8",
  });
  assert.equal((showFull.match(/^Use pk-[a-z]+\./gm) || []).length, 11);

  const promptOut = execFileSync(process.execPath, [INSTALLER, "prompt", "pk-setup"], {
    encoding: "utf8",
  });
  assert.equal(promptOut.startsWith("---"), false);
  assert.match(promptOut, /## Example/);

  const badPrompt = runCli(["prompt", "discover"]);
  assert.equal(badPrompt.status, 1);
});

test("add supports --dry-run, --yes, aliases, full kit, shared-dest dedup, and workspace scaffold", () => {
  const { tmp, cwd, env } = makeTempEnv();

  try {
    const dry = runCli(["add", "discover", "--agent", "codex,cursor", "--dry-run"], { cwd, env });
    assert.equal(dry.status, 0);
    assert.match(dry.stdout, /Dry run\. No files were changed\./);
    assert.match(dry.stdout, /Codex/);
    assert.match(dry.stdout, /Cursor/);
    assert.equal(fs.existsSync(path.join(cwd, ".codex")), false);
    assert.equal(fs.existsSync(path.join(cwd, ".cursor")), false);
    assert.equal(fs.existsSync(path.join(cwd, "job-search")), false);

    // Non-TTY without --yes or --dry-run prints plan and exits 1 without writing.
    const unapproved = runCli(["add", "discover", "--agent", "codex"], { cwd, env });
    assert.equal(unapproved.status, 1);
    assert.match(unapproved.stdout, /Copy to:/);
    assert.match(unapproved.stderr, /--yes/);
    assert.equal(fs.existsSync(path.join(cwd, ".codex")), false);

    // Preserve pre-existing profile.md while scaffolding missing workspace files.
    fs.mkdirSync(path.join(cwd, "job-search"), { recursive: true });
    fs.writeFileSync(path.join(cwd, "job-search", "profile.md"), "# KEEP ME\n");

    const approved = runCli(["add", "discover", "--agent", "codex,cursor", "--yes"], { cwd, env });
    assert.equal(approved.status, 0);
    for (const skill of ["pk-setup", "pk-scrape", "pk-rank", "pk-safety"]) {
      assert.equal(fs.existsSync(path.join(cwd, ".codex", "skills", skill, "SKILL.md")), true);
      assert.equal(fs.existsSync(path.join(cwd, ".cursor", "skills", skill, "SKILL.md")), true);
    }
    assert.equal(fs.readFileSync(path.join(cwd, "job-search", "profile.md"), "utf8"), "# KEEP ME\n");
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "applications.csv")), true);

    // Shared destination deduplication: universal + amp both map to .agents/skills.
    const dedup = runCli(["add", "pk-salary", "--agent", "universal,amp", "--yes"], { cwd, env });
    assert.equal(dedup.status, 0);
    assert.match(dedup.stdout, /Shared skills folder; one copy per skill\./);
    assert.equal((dedup.stdout.match(/Copied pk-salary ->/g) || []).length, 1);
    assert.equal(fs.existsSync(path.join(cwd, ".agents", "skills", "pk-salary", "SKILL.md")), true);

    // 'full' alias + agent alias ('claude').
    const full = runCli(["add", "full", "--agent", "claude", "--yes"], { cwd, env });
    assert.equal(full.status, 1); // pk-salary already exists in .agents/skills!
    assert.match(full.stderr, /Existing skill left unchanged:/);

    const cwd2 = path.join(tmp, "work2");
    fs.mkdirSync(cwd2, { recursive: true });
    const fullOk = runCli(["add", "full", "--agent", "claude", "--yes"], { cwd: cwd2, env });
    assert.equal(fullOk.status, 0);
    assert.equal((fullOk.stdout.match(/Copied pk-/g) || []).length, 11);
    assert.equal(fs.existsSync(path.join(cwd2, ".claude", "skills", "pk-sync", "SKILL.md")), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("add refuses existing skill dirs, home dir, symlinked segments, unknown agents, and wildcards", () => {
  const { tmp, fakeHome, cwd, env } = makeTempEnv();

  try {
    // Unknown / wildcard / conflicting flags.
    assert.equal(runCli(["add", "discover", "--agent", "bogus-agent", "--dry-run"], { cwd, env }).status, 1);
    assert.equal(runCli(["add", "discover", "--agent", "*", "--dry-run"], { cwd, env }).status, 1);
    assert.equal(runCli(["add", "discover", "--agent", "codex", "--yes", "--dry-run"], { cwd, env }).status, 1);
    assert.equal(runCli(["add", "discover"], { cwd, env }).status, 1);

    // Refuse installing into home dir as project scope.
    const inHome = runCli(["add", "pk-setup", "--agent", "codex", "--yes"], { cwd: fakeHome, env });
    assert.equal(inHome.status, 1);
    assert.match(inHome.stderr, /home directory/i);

    // Refuse existing direct skill dir.
    const existingSkillDir = path.join(cwd, ".codex", "skills", "pk-setup");
    fs.mkdirSync(existingSkillDir, { recursive: true });
    fs.writeFileSync(path.join(existingSkillDir, "SKILL.md"), "# custom\n");
    const existsRes = runCli(["add", "pk-setup", "--agent", "codex", "--yes"], { cwd, env });
    assert.equal(existsRes.status, 1);
    assert.match(existsRes.stderr, /Existing skill left unchanged/);
    assert.equal(fs.readFileSync(path.join(existingSkillDir, "SKILL.md"), "utf8"), "# custom\n");

    // Refuse symlinked destination segment.
    const outside = path.join(tmp, "outside");
    fs.mkdirSync(outside, { recursive: true });
    fs.symlinkSync(outside, path.join(cwd, ".cursor"));
    const symRes = runCli(["add", "pk-rank", "--agent", "cursor", "--yes"], { cwd, env });
    assert.equal(symRes.status, 1);
    assert.match(symRes.stderr, /Refusing to follow or replace/);
    assert.equal(fs.existsSync(path.join(outside, "skills")), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("installSkill copies mcp/, skill/agents/, and .claude-plugin/plugin.json when present", () => {
  const { tmp } = makeTempEnv();
  const fakePkg = path.join(tmp, "pkg");
  const target = path.join(tmp, "target");

  fs.mkdirSync(path.join(fakePkg, "skill", "references"), { recursive: true });
  fs.mkdirSync(path.join(fakePkg, "skill", "agents"), { recursive: true });
  fs.mkdirSync(path.join(fakePkg, "tools"), { recursive: true });
  fs.mkdirSync(path.join(fakePkg, "templates", "docs"), { recursive: true });
  fs.mkdirSync(path.join(fakePkg, "mcp"), { recursive: true });
  fs.mkdirSync(path.join(fakePkg, ".claude-plugin"), { recursive: true });

  fs.writeFileSync(path.join(fakePkg, "skill", "SKILL.md"), "---\nname: placementkit\n---\n");
  fs.writeFileSync(path.join(fakePkg, "skill", "references", "guide.md"), "# guide\n");
  fs.writeFileSync(path.join(fakePkg, "skill", "agents", "posting-fetcher.md"), "# fetcher\n");
  fs.writeFileSync(path.join(fakePkg, "tools", "helper.js"), "module.exports = {};\n");
  fs.writeFileSync(path.join(fakePkg, "templates", "docs", "note.md"), "# note\n");
  fs.writeFileSync(path.join(fakePkg, "mcp", "server.js"), "// mcp\n");
  fs.writeFileSync(path.join(fakePkg, ".claude-plugin", "plugin.json"), '{"name":"placementkit"}\n');

  try {
    installSkill(target, fakePkg);
    for (const rel of [
      "SKILL.md",
      "references/guide.md",
      "agents/posting-fetcher.md",
      "tools/helper.js",
      "templates/note.md",
      "mcp/server.js",
      "plugin.json",
    ]) {
      assert.equal(fs.existsSync(path.join(target, rel)), true, `missing ${rel}`);
    }
    assert.equal(
      fs.readFileSync(path.join(target, "plugin.json"), "utf8"),
      '{"name":"placementkit"}\n'
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("CLI --help, -h, help, --version, -v, and version work cleanly", () => {
  for (const arg of ["--help", "-h", "help"]) {
    const out = execFileSync(process.execPath, [INSTALLER, arg], { encoding: "utf8" });
    assert.match(out, /placementkit/);
    assert.match(out, /--print-mcp-config/);
    assert.match(out, /\blist\b/);
    assert.match(out, /\bagents\b/);
    assert.match(out, /\bfind\b/);
    assert.match(out, /\bshow\b/);
    assert.match(out, /\bprompt\b/);
    assert.match(out, /\badd\b/);
    assert.match(out, /\bdoctor\b/);
    assert.match(out, /\bmcp\b/);
    assert.match(out, /\binternships\b/);
    assert.match(out, /\bportals\b/);
    assert.match(out, /\bvalidate\b/);
  }

  for (const arg of ["--version", "-v", "version"]) {
    const out = execFileSync(process.execPath, [INSTALLER, arg], { encoding: "utf8" });
    assert.equal(out.trim(), PKG_VERSION);
  }
});

test("install --print-mcp-config prints Claude Code, Codex, and OpenCode snippets", () => {
  const { tmp, fakeHome, cwd, env } = makeTempEnv();
  fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".codex"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".config", "opencode"), { recursive: true });

  try {
    const out = execFileSync(process.execPath, [INSTALLER, "install", "--print-mcp-config"], {
      cwd,
      env,
      encoding: "utf8",
    });

    assert.match(out, /"mcpServers"/);
    assert.match(out, /\[mcp_servers\.placementkit\]/);
    assert.match(out, /"mcp"/);

    assert.equal(
      out.includes(path.join(fakeHome, ".claude", "skills", "placementkit", "mcp", "server.js")),
      true
    );
    assert.equal(
      out.includes(path.join(fakeHome, ".codex", "skills", "placementkit", "mcp", "server.js")),
      true
    );
    assert.equal(
      out.includes(
        path.join(fakeHome, ".config", "opencode", "skills", "placementkit", "mcp", "server.js")
      ),
      true
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("doctor reports Node, optional binaries, agent dirs, and job-search status", () => {
  const { tmp, fakeHome, cwd, env } = makeTempEnv();
  fs.mkdirSync(path.join(fakeHome, ".claude", "skills", "placementkit", "mcp"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".claude", "skills", "placementkit", "SKILL.md"), "# ok\n");
  fs.writeFileSync(
    path.join(fakeHome, ".claude", "skills", "placementkit", "mcp", "server.js"),
    "// ok\n"
  );
  fs.mkdirSync(path.join(cwd, "job-search"), { recursive: true });
  fs.writeFileSync(path.join(cwd, "job-search", "profile.md"), "# ok\n");

  try {
    const report = runDoctor({
      home: fakeHome,
      cwd,
      probe: (cmd) =>
        cmd === "pdftotext"
          ? { available: true, version: "pdftotext version 24.0" }
          : { available: false, version: null },
    });

    assert.equal(report.node.ok, true);
    assert.equal(report.poppler.pdftotext.available, true);
    assert.equal(report.poppler.pdfinfo.available, false);
    assert.equal(report.tex.lualatex.available, false);
    assert.equal(report.bun.available, false);
    assert.equal(report.agents[0].detected, true);
    assert.equal(report.agents[0].skillInstalled, true);
    assert.equal(report.agents[0].mcpInstalled, true);
    assert.equal(report.agents[1].detected, false);
    assert.equal(report.workspace.exists, true);
    assert.equal(report.workspace.files["profile.md"], true);
    assert.equal(report.workspace.files["applications.csv"], false);

    const out = execFileSync(process.execPath, [INSTALLER, "doctor"], {
      cwd,
      env,
      encoding: "utf8",
    });
    assert.match(out, /Node\.js:/);
    assert.match(out, /pdftotext \(Poppler\):/);
    assert.match(out, /pdfinfo \(Poppler\):/);
    assert.match(out, /lualatex \(TeX\):/);
    assert.match(out, /bun \(portal CLIs\):/);
    assert.match(out, /Claude Code: detected \(skill ok, mcp ok\)/);
    assert.match(out, /profile\.md: present/);
    assert.match(out, /applications\.csv: missing/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("unknown commands exit non-zero cleanly", () => {
  const res = runCli(["bogus-cmd"]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /unknown command: bogus-cmd/);
});
