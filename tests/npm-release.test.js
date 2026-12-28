"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  PACKAGE_NAME,
  REPOSITORY,
  STATIC_PACK_FILES,
  WORKFLOW_REF,
  checkGate,
  checkPack,
  checkPublicRegistry,
  checkRegistry,
  checkVersionSync,
  readManifests,
} = require("../scripts/npm-release");

const root = path.resolve(__dirname, "..");

const runtime = {
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REPOSITORY: REPOSITORY,
  GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: "a".repeat(40),
  GITHUB_WORKFLOW_SHA: "a".repeat(40),
  GITHUB_WORKFLOW_REF: WORKFLOW_REF,
  RUNNER_ENVIRONMENT: "github-hosted",
};

const released = {
  name: PACKAGE_NAME,
  version: "1.0.0",
  repository: { url: `git+https://github.com/${REPOSITORY}.git` },
};
const candidate = { ...released, version: "1.1.0" };
const staging = {
  ...runtime,
  GITHUB_REF_PROTECTED: "true",
  RELEASE_MODE: "stage",
  RELEASE_VERSION: candidate.version,
  GITHUB_ACTOR: "soumyachk101",
  GITHUB_TRIGGERING_ACTOR: "soumyachk101",
};

function makeManifests(version) {
  return {
    rootPlugin: { version },
    claudePlugin: { version },
    skillsIndex: { skills: [{ name: "pk-setup", version }] },
    mcpServerSource: `const SERVER_INFO = { name: "placementkit", version: "${version}" };`,
  };
}

test("repo manifests are currently in sync with package.json", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.doesNotThrow(() => checkVersionSync(pkg.version, readManifests(root)));
});

test("verify is default and rejects mismatched version or unsynced manifests", () => {
  assert.deepEqual(checkGate(runtime, released, makeManifests("1.0.0")), {
    mode: "verify",
    version: "1.0.0",
  });
  assert.deepEqual(
    checkGate({ ...runtime, RELEASE_VERSION: "1.0.0" }, released, makeManifests("1.0.0")),
    { mode: "verify", version: "1.0.0" }
  );
  assert.throws(
    () => checkGate({ ...runtime, RELEASE_VERSION: "1.1.0" }, released, makeManifests("1.0.0")),
    /must match/
  );
  assert.throws(
    () => checkGate(runtime, released, { ...makeManifests("1.0.0"), rootPlugin: { version: "0.9.0" } }),
    /plugin\.json/
  );
  assert.throws(
    () => checkGate(runtime, released, { ...makeManifests("1.0.0"), claudePlugin: { version: "0.9.0" } }),
    /\.claude-plugin\/plugin\.json/
  );
  assert.throws(
    () =>
      checkGate(runtime, released, {
        ...makeManifests("1.0.0"),
        skillsIndex: { skills: [{ name: "pk-setup", version: "0.9.0" }] },
      }),
    /skills\/index\.json/
  );
  assert.throws(
    () =>
      checkGate(runtime, released, {
        ...makeManifests("1.0.0"),
        mcpServerSource: 'const SERVER_INFO = { name: "placementkit", version: "0.9.0" };',
      }),
    /mcp\/server\.js/
  );
});

test("staging accepts a new stable version only on protected canonical main", () => {
  assert.deepEqual(checkGate(staging, candidate, makeManifests("1.1.0")), {
    mode: "stage",
    version: "1.1.0",
  });
  const rejects = [
    [{ GITHUB_EVENT_NAME: "push" }, /dispatch/],
    [{ GITHUB_EVENT_NAME: "pull_request_target" }, /dispatch/],
    [{ GITHUB_REPOSITORY: "fork/placementkit" }, /canonical/],
    [{ GITHUB_REF: "refs/tags/v1.1.0" }, /main/],
    [{ GITHUB_REF: "refs/heads/dev" }, /main/],
    [{ GITHUB_SHA: "a".repeat(39), GITHUB_WORKFLOW_SHA: "a".repeat(39) }, /commit SHA/],
    [{ GITHUB_WORKFLOW_SHA: "b".repeat(40) }, /Workflow commit/],
    [{ GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/other.yml@refs/heads/main` }, /workflow ref/],
    [{ RUNNER_ENVIRONMENT: "self-hosted" }, /GitHub-hosted/],
    [{ GITHUB_ACTOR: "contributor" }, /owner may dispatch/],
    [{ GITHUB_TRIGGERING_ACTOR: "contributor" }, /owner may rerun/],
    [{ GITHUB_REF_PROTECTED: "false" }, /protected/],
    [{ GITHUB_REF_PROTECTED: undefined }, /protected/],
    [{ RELEASE_MODE: "publish" }, /verify or stage/],
    [{ RELEASE_VERSION: "" }, /stable/],
    [{ RELEASE_VERSION: "1.2.0" }, /must match/],
    [{ RELEASE_VERSION: "1.1.0-beta.1" }, /stable/],
    [{ RELEASE_VERSION: "01.1.0" }, /stable/],
    [{ RELEASE_VERSION: "9007199254740992.0.0" }, /safe integers/],
  ];
  for (const [overrides, pattern] of rejects) {
    assert.throws(() => checkGate({ ...staging, ...overrides }, candidate, makeManifests("1.1.0")), pattern);
  }
  assert.throws(
    () => checkGate({ ...staging, RELEASE_VERSION: "1.0.0" }, released, makeManifests("1.0.0")),
    /newer than 1\.0\.0/
  );
  for (const fields of [
    { name: "other-package" },
    { repository: { url: "git+https://github.com/fork/placementkit.git" } },
    { publishConfig: { registry: "https://example.test" } },
    { private: true },
  ]) {
    assert.throws(
      () => checkGate(staging, { ...candidate, ...fields }, makeManifests("1.1.0")),
      /Unexpected|unreviewed/
    );
  }
});

test("registry checks fail closed for duplicate, older, or missing versions", () => {
  const pack = (...versions) => ({
    name: PACKAGE_NAME,
    versions: Object.fromEntries(versions.map((v) => [v, {}])),
  });
  assert.doesNotThrow(() => checkRegistry(pack("1.0.0", "1.1.0-beta.1"), "1.1.0"));
  assert.throws(() => checkRegistry(pack("1.0.0", "1.1.0"), "1.1.0"), /already published/);
  assert.throws(() => checkRegistry(pack("1.0.0", "2.0.0"), "1.1.0"), /behind/);
  assert.throws(() => checkRegistry(pack(), "1.1.0"), /already exist/);
  assert.throws(() => checkRegistry({ ...pack("1.0.0"), name: "wrong" }, "1.1.0"), /Unexpected/);
  assert.throws(() => checkRegistry({ name: PACKAGE_NAME, versions: [] }, "1.1.0"), /version history/);
});

test("packument request pins registry URL, disables redirects, and rejects errors", async () => {
  await checkPublicRegistry("1.1.0", async (url, options) => {
    assert.equal(url, "https://registry.npmjs.org/placementkit");
    assert.deepEqual(Object.keys(options.headers), ["Accept"]);
    assert.equal(options.redirect, "error");
    assert.equal(options.method, undefined);
    return { status: 200, json: async () => ({ name: PACKAGE_NAME, versions: { "1.0.0": {} } }) };
  });
  for (const status of [302, 401, 403, 404, 429, 500]) {
    await assert.rejects(() => checkPublicRegistry("1.1.0", async () => ({ status })), /blocked/);
  }
});

test("checkPack supports npm 11 array and npm 12 object formats and enforces allowlist + executable bit", () => {
  const skills = ["pk-setup"];
  const files = [...STATIC_PACK_FILES, "skills/pk-setup/SKILL.md"].map((p) => ({
    path: p,
    mode: p === "bin/install.js" ? 0o755 : 0o644,
  }));
  const entry = {
    name: PACKAGE_NAME,
    version: "1.1.0",
    filename: "placementkit-1.1.0.tgz",
    files,
  };
  assert.equal(checkPack([entry], skills, "1.1.0"), entry);
  assert.equal(checkPack({ [PACKAGE_NAME]: entry }, skills, "1.1.0"), entry);
  assert.throws(() => checkPack([entry, entry], skills, "1.1.0"), /one package/);
  assert.throws(() => checkPack([{ ...entry, version: "1.0.0" }], skills, "1.1.0"));
  assert.throws(() => checkPack([{ ...entry, filename: "../placementkit-1.1.0.tgz" }], skills, "1.1.0"));
  assert.throws(
    () => checkPack([{ ...entry, files: [...files, { path: ".npmrc", mode: 0o644 }] }], skills, "1.1.0"),
    /unexpected/
  );
  assert.throws(
    () => checkPack([{ ...entry, files: files.filter((f) => f.path !== "LICENSE") }], skills, "1.1.0"),
    /missing/
  );
  assert.throws(
    () => checkPack([{ ...entry, files: files.map((f) => ({ ...f, mode: 0o644 })) }], skills, "1.1.0"),
    /executable/
  );
});

test("publish.yml isolates OIDC permission to the protected stage job and pins action SHAs", () => {
  const source = fs.readFileSync(path.join(root, ".github/workflows/publish.yml"), "utf8");
  assert.match(source, /\n  workflow_dispatch:/);
  assert.doesNotMatch(source, /\n  (push|pull_request|pull_request_target):/);
  assert.match(source, /^permissions: \{\}/m);
  assert.match(source, /default: verify/);
  assert.match(source, /environment: npm-release/);
  assert.match(source, /id-token: write/);
  assert.match(source, /PLACEMENTKIT_NPM_STAGE_ENABLED/);
  assert.match(source, /github\.ref_protected/);
  assert.match(source, /github\.actor == 'soumyachk101'/);
  assert.match(source, /github\.triggering_actor == 'soumyachk101'/);
  assert.match(source, /sha256sum --check --strict[\s\S]+npm stage publish \.\/placementkit\.tgz/);
  assert.doesNotMatch(source, /secrets\.|NODE_AUTH_TOKEN|NPM_TOKEN|\bnpm publish\b|npm login/);
  assert.doesNotMatch(source, /persist-credentials:\s*true/);
  assert.equal((source.match(/npm stage publish/g) || []).length, 1);

  const usesLines = [...source.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
  assert.ok(usesLines.length >= 5);
  for (const ref of usesLines) {
    assert.match(ref, /^actions\/[a-z-]+@[0-9a-f]{40}$/);
  }
});
