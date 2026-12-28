#!/usr/bin/env node
/**
 * [INPUT]: reads release metadata, npm registry packument, and npm pack JSON reports
 * [OUTPUT]: validates release gates, synced manifest versions, allowed package files, and archive SHA-256
 * [POS]: zero-dependency guard script invoked by .github/workflows/publish.yml before staging
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const REPOSITORY = "soumyachk101/placementkit";
const PACKAGE_NAME = "placementkit";
const OWNER = "soumyachk101";
const WORKFLOW_REF = `${REPOSITORY}/.github/workflows/publish.yml@refs/heads/main`;
const REGISTRY_ENDPOINT = "https://registry.npmjs.org/placementkit";
const EXISTING_RELEASE = "1.0.0";
const STABLE_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SKILL_SLUG_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const ROOT = path.resolve(__dirname, "..");

const STATIC_PACK_FILES = [
  ".claude-plugin/plugin.json",
  "LICENSE",
  "README.md",
  "bin/install.js",
  "kits.json",
  "lib/agents-registry.js",
  "lib/catalog.js",
  "mcp/server.js",
  "package.json",
  "plugin.json",
  "skill/SKILL.md",
  "skill/agents/application-reviewer.md",
  "skill/agents/posting-fetcher.md",
  "skill/agents/posting-scorer.md",
  "skill/references/cv-and-cover-letter.md",
  "skill/references/email-sync.md",
  "skill/references/fit-ranking.md",
  "skill/references/internship-finder.md",
  "skill/references/interview-prep.md",
  "skill/references/outcome-tracking.md",
  "skill/references/pipeline-sync.md",
  "skill/references/portal-search.md",
  "skill/references/salary-benchmarking.md",
  "skill/references/setup-and-profile.md",
  "skill/references/upskill-plan.md",
  "skill/references/web-research-and-safety.md",
  "skills/index.json",
  "templates/applications.csv",
  "templates/applications.md",
  "templates/docs/application-outcome.md",
  "templates/docs/cover-letter/cover.tex",
  "templates/docs/custom-template.md",
  "templates/docs/cv/main.tex",
  "templates/docs/documents-readme.md",
  "templates/docs/portal-skill.md",
  "templates/docs/salary-data.example.json",
  "templates/profile.md",
  "templates/search-queries.md",
  "templates/watchlist.json",
  "tools/ats-search.js",
  "tools/email-sync.js",
  "tools/fetch-page.js",
  "tools/html-report.js",
  "tools/internship-guard.js",
  "tools/job-key.js",
  "tools/lib/charset.js",
  "tools/lib/fs-utils.js",
  "tools/lib/xlsx-reader.js",
  "tools/pipeline-sync.js",
  "tools/portal-manager.js",
  "tools/posting-guard.js",
  "tools/rank-state.js",
  "tools/report-data.js",
  "tools/robots-check.js",
  "tools/salary-import.js",
  "tools/salary-lookup.js",
  "tools/scrape-state.js",
  "tools/search-stats.js",
  "tools/validate-pkg.js",
  "tools/verify-layout.js",
  "tools/verify-pdf.js",
];

function readJson(relPath, rootDir = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relPath), "utf8"));
}

function readManifests(rootDir = ROOT) {
  return {
    rootPlugin: readJson("plugin.json", rootDir),
    claudePlugin: readJson(".claude-plugin/plugin.json", rootDir),
    skillsIndex: readJson("skills/index.json", rootDir),
    mcpServerSource: fs.readFileSync(path.join(rootDir, "mcp/server.js"), "utf8"),
  };
}

function digest(algorithm, bytes, encoding) {
  return crypto.createHash(algorithm).update(bytes).digest(encoding);
}

function versionParts(text) {
  assert.ok(
    typeof text === "string" && text === text.trim() && STABLE_RE.test(text),
    "A stable X.Y.Z version is required."
  );
  const parts = text.split(".").map(Number);
  assert.ok(parts.every(Number.isSafeInteger), "Version components must be safe integers.");
  return parts;
}

function compareVersions(a, b) {
  const [aMaj, aMin, aPatch] = versionParts(a);
  const [bMaj, bMin, bPatch] = versionParts(b);
  return aMaj - bMaj || aMin - bMin || aPatch - bPatch;
}

function checkVersionSync(version, manifests) {
  if (!manifests) return;
  assert.equal(manifests.rootPlugin?.version, version, "plugin.json version must match package.json.");
  assert.equal(
    manifests.claudePlugin?.version,
    version,
    ".claude-plugin/plugin.json version must match package.json."
  );
  const entries = manifests.skillsIndex?.skills;
  assert.ok(Array.isArray(entries) && entries.length > 0, "skills/index.json must list skills.");
  for (const entry of entries) {
    assert.equal(
      entry.version,
      version,
      `skills/index.json version for ${entry.name} must match package.json.`
    );
  }
  const serverInfoMatch = manifests.mcpServerSource?.match(
    /const\s+SERVER_INFO\s*=\s*\{\s*name:\s*["']placementkit["'],\s*version:\s*["']([^"']+)["']\s*\}/
  );
  assert.equal(
    serverInfoMatch?.[1],
    version,
    "mcp/server.js SERVER_INFO.version must match package.json."
  );
}

function checkGate(env, meta, manifests) {
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch", "Release checks must be dispatched manually.");
  assert.equal(env.GITHUB_REPOSITORY, REPOSITORY, "Release checks must run in the canonical repository.");
  assert.equal(env.GITHUB_REF, "refs/heads/main", "Release checks must run on main.");
  assert.equal(env.GITHUB_WORKFLOW_REF, WORKFLOW_REF, "Unexpected release workflow or workflow ref.");
  assert.equal(env.GITHUB_WORKFLOW_SHA, env.GITHUB_SHA, "Workflow commit must match the tested source.");
  assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted", "Use a GitHub-hosted runner.");
  assert.ok(
    typeof env.GITHUB_SHA === "string" && env.GITHUB_SHA.length === 40 && /^[0-9a-f]+$/.test(env.GITHUB_SHA),
    "Missing exact commit SHA."
  );
  assert.equal(meta.name, PACKAGE_NAME, "Unexpected package name.");
  assert.equal(meta.repository?.url, `git+https://github.com/${REPOSITORY}.git`, "Unexpected npm repository.");
  assert.ok(
    meta.private !== true && meta.publishConfig === undefined,
    "Package has unreviewed publishing settings."
  );
  versionParts(meta.version);
  checkVersionSync(meta.version, manifests);

  const mode = env.RELEASE_MODE ?? "verify";
  assert.ok(mode === "verify" || mode === "stage", "Select verify or stage.");
  const expected = env.RELEASE_VERSION ?? "";
  if (mode === "stage" || expected) {
    versionParts(expected);
    assert.equal(expected, meta.version, "Requested version must match package.json exactly.");
  }
  if (mode === "stage") {
    assert.equal(env.GITHUB_REF_PROTECTED, "true", "Staging requires a protected main branch.");
    assert.equal(env.GITHUB_ACTOR, OWNER, "Only the owner may dispatch stage mode.");
    assert.equal(env.GITHUB_TRIGGERING_ACTOR, OWNER, "Only the owner may rerun stage mode.");
    assert.ok(
      compareVersions(expected, EXISTING_RELEASE) > 0,
      `Staging requires a new version newer than ${EXISTING_RELEASE}.`
    );
  }
  return { mode, version: meta.version };
}

function checkRegistry(packument, version) {
  versionParts(version);
  assert.equal(packument?.name, PACKAGE_NAME, "Unexpected public registry response.");
  const entries = packument.versions;
  assert.ok(entries && typeof entries === "object" && !Array.isArray(entries), "Missing public version history.");
  assert.ok(Object.keys(entries).length > 0, "The npm package must already exist.");
  assert.ok(!Object.prototype.hasOwnProperty.call(entries, version), `${version} is already published.`);
  for (const released of Object.keys(entries).filter((key) => STABLE_RE.test(key))) {
    assert.ok(
      compareVersions(version, released) > 0,
      "Staging would move latest behind a published stable version."
    );
  }
}

async function checkPublicRegistry(version, request = fetch) {
  const response = await request(REGISTRY_ENDPOINT, {
    headers: { Accept: "application/vnd.npm.install-v1+json" },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, 200, "Could not verify the existing npm package. Staging is blocked.");
  checkRegistry(await response.json(), version);
}

function unwrapPackReport(report) {
  // npm 11 returns a single-element array; npm 12 returns an object keyed by package name.
  if (Array.isArray(report)) {
    assert.equal(report.length, 1, "Expected exactly one package.");
    return report[0];
  }
  if (report && typeof report === "object") {
    const keys = Object.keys(report);
    assert.equal(keys.length, 1, "Expected exactly one package.");
    assert.equal(keys[0], PACKAGE_NAME, "Unexpected package key in pack report.");
    return report[keys[0]];
  }
  assert.fail("Unexpected npm pack JSON report shape.");
}

function checkPack(report, skills, version) {
  const entry = unwrapPackReport(report);
  assert.equal(entry.name, PACKAGE_NAME);
  assert.equal(entry.version, version);
  assert.equal(entry.filename, `${PACKAGE_NAME}-${version}.tgz`);
  assert.ok(Array.isArray(entry.files));
  assert.ok(Array.isArray(skills) && skills.length > 0 && new Set(skills).size === skills.length);
  for (const name of skills) {
    assert.match(name, SKILL_SLUG_RE);
  }
  const allowed = [
    ...STATIC_PACK_FILES,
    ...skills.map((name) => `skills/${name}/SKILL.md`),
  ].sort();
  const actual = entry.files.map((file) => file.path).sort();
  assert.deepEqual(actual, allowed, "Tarball contains missing or unexpected files.");
  const binEntry = entry.files.find((file) => file.path === "bin/install.js");
  assert.ok(binEntry && (binEntry.mode & 0o111) === 0o111, "bin/install.js must be executable.");
  return entry;
}

async function run(command) {
  const meta = readJson("package.json");
  const manifests = readManifests();
  const { mode, version } = checkGate(process.env, meta, manifests);
  const output = process.env.GITHUB_OUTPUT;
  if (command === "gate") {
    if (mode === "stage") await checkPublicRegistry(version);
    console.log(`Approved for ${mode} checks: ${PACKAGE_NAME}@${version} at ${process.env.GITHUB_SHA}`);
    if (output) fs.appendFileSync(output, `mode=${mode}\n`);
    return;
  }
  assert.equal(command, "pack", "Use gate or pack.");
  const folder = process.env.PACK_DIRECTORY;
  assert.ok(folder, "Missing PACK_DIRECTORY.");
  const skills = manifests.skillsIndex.skills.map((skill) => skill.name);
  const readReport = (name) => JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
  checkPack(readReport("dry-pack.json"), skills, version);
  const packed = checkPack(readReport("pack.json"), skills, version);
  const bytes = fs.readFileSync(path.join(folder, packed.filename));
  assert.equal(
    packed.integrity,
    `sha512-${digest("sha512", bytes, "base64")}`,
    "Pack report integrity mismatch."
  );
  const sha256 = digest("sha256", bytes, "hex");
  fs.copyFileSync(path.join(folder, packed.filename), path.join(folder, "placementkit.tgz"));
  console.log(`Verified ${packed.files.length} allowed files. SHA-256: ${sha256}`);
  if (output) fs.appendFileSync(output, `sha256=${sha256}\n`);
}

if (require.main === module) {
  run(process.argv[2]).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  REPOSITORY,
  PACKAGE_NAME,
  OWNER,
  WORKFLOW_REF,
  REGISTRY_ENDPOINT,
  EXISTING_RELEASE,
  STATIC_PACK_FILES,
  checkVersionSync,
  checkGate,
  checkRegistry,
  checkPublicRegistry,
  unwrapPackReport,
  checkPack,
  readManifests,
};
