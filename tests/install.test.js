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

test("installer installs into detected agents and never overwrites existing user files", () => {
  const { tmp, fakeHome, cwd, env } = makeTempEnv();
  fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".codex"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".config", "opencode"), { recursive: true });
  fs.mkdirSync(path.join(cwd, "job-search"), { recursive: true });
  fs.writeFileSync(path.join(cwd, "job-search", "profile.md"), "# MY REAL PROFILE\n");

  try {
    const out = execFileSync(process.execPath, [INSTALLER], {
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
    assert.equal(fs.existsSync(path.join(cwd, "job-search", "documents", "applications")), true);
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
    assert.match(out, /\bdoctor\b/);
    assert.match(out, /\bmcp\b/);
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
  const res = spawnSync(process.execPath, [INSTALLER, "bogus-cmd"], { encoding: "utf8" });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /unknown command: bogus-cmd/);
});
