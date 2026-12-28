"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const INSTALLER = path.join(__dirname, "..", "bin", "install.js");

test("installer installs into detected agents and never overwrites existing user files", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pk-install-"));
  const fakeHome = path.join(tmp, "home");
  const cwd = path.join(tmp, "work");
  fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".codex"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".config", "opencode"), { recursive: true });
  fs.mkdirSync(path.join(cwd, "job-search"), { recursive: true });
  fs.writeFileSync(path.join(cwd, "job-search", "profile.md"), "# MY REAL PROFILE\n");

  try {
    const out = execFileSync(process.execPath, [INSTALLER], {
      cwd,
      env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome },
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
