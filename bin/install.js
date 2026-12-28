#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:os, node:path; reads skill/, tools/, and templates/ from package root
 * [OUTPUT]: installs placementkit into detected agent skill dirs and scaffolds job-search/ non-destructively
 * [POS]: npm bin entrypoint (`npx placementkit`)
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.join(__dirname, "..");
const home = os.homedir();
const targets = [
  { name: "Claude Code", dir: path.join(home, ".claude", "skills", "placementkit") },
  { name: "Codex", dir: path.join(home, ".codex", "skills", "placementkit") },
  { name: "OpenCode", dir: path.join(home, ".config", "opencode", "skills", "placementkit") },
];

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

function installSkill(targetDir, pkgRoot) {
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
}

function scaffoldWorkspace(cwd, pkgRoot) {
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

function main() {
  let installed = 0;
  for (const t of targets) {
    const parent = path.dirname(path.dirname(t.dir));
    if (!fs.existsSync(parent)) continue;
    installSkill(t.dir, root);
    console.log(`installed for ${t.name}: ${t.dir}`);
    installed++;
  }

  const created = scaffoldWorkspace(process.cwd(), root);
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
}

if (require.main === module) {
  main();
}

module.exports = { installSkill, scaffoldWorkspace, copyDirRecursive };
