#!/usr/bin/env node
const fs = require("fs");
const os = require("os");
const path = require("path");

const root = path.join(__dirname, "..");
const home = os.homedir();
const targets = [
  { name: "Claude Code", dir: path.join(home, ".claude", "skills", "placementkit") },
  { name: "Codex", dir: path.join(home, ".codex", "skills", "placementkit") },
  { name: "OpenCode", dir: path.join(home, ".config", "opencode", "skills", "placementkit") },
];

let installed = 0;
for (const t of targets) {
  const parent = path.dirname(path.dirname(t.dir));
  if (!fs.existsSync(parent)) continue;
  fs.mkdirSync(t.dir, { recursive: true });
  fs.copyFileSync(path.join(root, "skill", "SKILL.md"), path.join(t.dir, "SKILL.md"));
  console.log(`installed for ${t.name}: ${t.dir}`);
  installed++;
}

const work = path.join(process.cwd(), "job-search");
fs.mkdirSync(work, { recursive: true });
for (const f of ["profile.md", "applications.md"]) {
  const dest = path.join(work, f);
  if (!fs.existsSync(dest)) {
    fs.copyFileSync(path.join(root, "templates", f), dest);
    console.log(`created ${dest}`);
  }
}

if (!installed) {
  console.log("no agent folder found (~/.claude, ~/.codex, ~/.config/opencode). skill file is at skill/SKILL.md, copy it manually.");
}
console.log("done. fill job-search/profile.md, then ask your agent to find matching jobs.");
