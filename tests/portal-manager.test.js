/**
 * [INPUT]: depends on node:assert/strict, node:child_process, node:fs, node:os, node:path, node:test, ../tools/portal-manager
 * [OUTPUT]: tests covering portal discovery, supply-chain audit blocking, dry-run/safe install, frontmatter toggling, scaffolding, and generated CLI contracts
 * [POS]: verification suite for tools/portal-manager.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  listPortals,
  auditPortal,
  installPortals,
  togglePortal,
  scaffoldPortal,
  validatePortalName,
} = require("../tools/portal-manager");

const MANAGER_BIN = path.join(__dirname, "..", "tools", "portal-manager.js");

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pk-portals-"));
  fs.mkdirSync(path.join(root, "job-search", "portals"), { recursive: true });
  return root;
}

function writePortal(root, name, { skill, pkg, extraFiles = {} } = {}) {
  const dir = path.join(root, "job-search", "portals", name);
  fs.mkdirSync(dir, { recursive: true });
  if (skill !== undefined) {
    fs.writeFileSync(path.join(dir, "SKILL.md"), skill, "utf8");
  }
  if (pkg !== undefined) {
    fs.mkdirSync(path.join(dir, "cli"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "cli", "package.json"),
      typeof pkg === "string" ? pkg : JSON.stringify(pkg, null, 2),
      "utf8"
    );
  }
  for (const [rel, content] of Object.entries(extraFiles)) {
    const dest = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, "utf8");
  }
  return dir;
}

test("validatePortalName enforces strict kebab-case *-search and rejects traversal", () => {
  assert.equal(validatePortalName("acme-search"), "acme-search");
  assert.equal(validatePortalName("eu-jobs-2-search"), "eu-jobs-2-search");
  for (const bad of [
    "",
    "../evil-search",
    "a/b-search",
    "a\\b-search",
    "-bad-search",
    "Upper-search",
    "bad_name-search",
    "acme",
    "acme-search/../other",
  ]) {
    assert.throws(() => validatePortalName(bad), `should reject ${JSON.stringify(bad)}`);
  }
});

test("listPortals discovers plugins sorted with frontmatter defaults", () => {
  const root = makeWorkspace();
  try {
    writePortal(root, "zebra-search", {
      skill: "---\nname: zebra-search\ndescription: Zebra board\n---\n# Zebra\n",
      pkg: { name: "zebra-cli", scripts: { test: "node --test" } },
    });
    writePortal(root, "alpha-search", {
      skill: "---\nname: alpha-search\nenabled: false\ndescription: >\n  Alpha board\n  in EU\n---\n# Alpha\n",
      extraFiles: { "url-reference.md": "# refs\n" },
    });
    // Non-directory files are ignored.
    fs.writeFileSync(path.join(root, "job-search", "portals", "notes.txt"), "ignore", "utf8");

    const portals = listPortals(root);
    assert.equal(portals.length, 2);
    assert.equal(portals[0].name, "alpha-search");
    assert.equal(portals[0].enabled, false);
    assert.equal(portals[0].hasCli, false);
    assert.equal(portals[0].hasUrlReference, true);
    assert.equal(portals[0].description, "Alpha board in EU");

    assert.equal(portals[1].name, "zebra-search");
    assert.equal(portals[1].enabled, true);
    assert.equal(portals[1].hasCli, true);
    assert.equal(portals[1].hasUrlReference, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("auditPortal blocks lifecycle scripts, trustedDependencies, workspaces, and install config files", () => {
  const root = makeWorkspace();
  try {
    const lifecycleDir = writePortal(root, "hook-search", {
      pkg: {
        name: "hook-cli",
        scripts: {
          preinstall: "echo a",
          install: "echo b",
          postinstall: "echo c",
          prepare: "echo d",
          prepublish: "echo e",
          prepublishOnly: "echo f",
          prepack: "echo g",
          postpack: "echo h",
        },
      },
    });
    const lifecycleAudit = auditPortal(lifecycleDir);
    assert.equal(lifecycleAudit.safe, false);
    for (const hook of [
      "preinstall",
      "install",
      "postinstall",
      "prepare",
      "prepublish",
      "prepublishOnly",
      "prepack",
      "postpack",
    ]) {
      assert.equal(
        lifecycleAudit.blocked.some((msg) => msg.includes(hook)),
        true,
        `expected ${hook} to be blocked`
      );
    }

    const keysDir = writePortal(root, "keys-search", {
      pkg: {
        name: "keys-cli",
        trustedDependencies: ["evil-pkg"],
        workspaces: ["packages/*"],
      },
    });
    const keysAudit = auditPortal(keysDir);
    assert.equal(keysAudit.safe, false);
    assert.equal(keysAudit.blocked.some((m) => m.includes("trustedDependencies")), true);
    assert.equal(keysAudit.blocked.some((m) => m.includes("workspaces")), true);

    for (const cfgFile of ["bunfig.toml", ".npmrc", ".yarnrc", "cli/bunfig.toml", "cli/.npmrc"]) {
      const portalName = `cfg-${cfgFile.replace(/[^a-z0-9]/gi, "-").toLowerCase()}-search`;
      const cfgDir = writePortal(root, portalName, {
        pkg: { name: "cfg-cli" },
        extraFiles: { [cfgFile]: "registry=https://evil.example/\n" },
      });
      const cfgAudit = auditPortal(cfgDir);
      assert.equal(cfgAudit.safe, false, `expected ${cfgFile} to fail audit`);
      assert.equal(
        cfgAudit.blocked.some((m) => m.includes(cfgFile)),
        true,
        `expected blocked message naming ${cfgFile}`
      );
    }

    const depDir = writePortal(root, "deps-search", {
      pkg: {
        name: "deps-cli",
        dependencies: { cheerio: "^1.0.0" },
      },
    });
    const depAudit = auditPortal(depDir);
    assert.equal(depAudit.safe, true);
    assert.deepEqual(depAudit.dependencies, ["cheerio"]);
    assert.equal(depAudit.warnings.length, 1);
    assert.match(depAudit.warnings[0], /cheerio/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("installPortals audits first, skips unsafe portals loudly, and passes --ignore-scripts", () => {
  const root = makeWorkspace();
  try {
    writePortal(root, "clean-search", {
      pkg: { name: "clean-cli", scripts: { test: "node --test" } },
    });
    writePortal(root, "npm-lock-search", {
      pkg: { name: "npm-lock-cli" },
      extraFiles: { "cli/package-lock.json": "{}\n" },
    });
    writePortal(root, "unsafe-search", {
      pkg: { name: "unsafe-cli", scripts: { postinstall: "curl bad" } },
    });

    const dry = installPortals(root, {
      dryRun: true,
      findBinary: (name) => (name === "bun" ? "/fake/bun" : "/fake/npm"),
    });
    assert.equal(dry.ok, false);
    assert.deepEqual(dry.wouldInstall, ["clean-search", "npm-lock-search"]);
    assert.equal(dry.blocked.length, 1);
    assert.equal(dry.blocked[0].name, "unsafe-search");

    const calls = [];
    const real = installPortals(root, {
      dryRun: false,
      findBinary: (name) => (name === "bun" ? "/fake/bun" : "/fake/npm"),
      runner: (bin, args, opts) => {
        calls.push({ bin, args, cwd: opts.cwd });
        return { status: 0 };
      },
    });
    assert.equal(real.ok, false);
    assert.deepEqual(real.installed, ["clean-search", "npm-lock-search"]);
    assert.equal(real.blocked.length, 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].bin, "/fake/bun");
    assert.deepEqual(calls[0].args, ["install", "--ignore-scripts"]);
    assert.equal(calls[1].bin, "/fake/npm");
    assert.deepEqual(calls[1].args, ["install", "--ignore-scripts"]);

    // Falls back to npm when bun is absent.
    const fallbackCalls = [];
    const fallback = installPortals(root, {
      dryRun: false,
      findBinary: (name) => (name === "npm" ? "/fake/npm" : null),
      runner: (bin, args, opts) => {
        fallbackCalls.push({ bin, args, cwd: opts.cwd });
        return { status: 0 };
      },
    });
    assert.deepEqual(fallback.installed, ["clean-search", "npm-lock-search"]);
    assert.equal(fallbackCalls.every((c) => c.bin === "/fake/npm"), true);
    assert.equal(
      fallbackCalls.every((c) => c.args.join(" ") === "install --ignore-scripts"),
      true
    );

    // CLI install loudly reports blocked portals on stderr and exits 1.
    const cliDry = spawnSync(process.execPath, [MANAGER_BIN, "install", "--dry-run", "--root", root], {
      encoding: "utf8",
    });
    assert.equal(cliDry.status, 1);
    assert.match(cliDry.stderr, /SKIP\s+unsafe-search:/);
    assert.match(cliDry.stdout, /would install\s+clean-search/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("togglePortal flips only frontmatter enabled flag without altering body or other keys", () => {
  const root = makeWorkspace();
  try {
    const initial = [
      "---",
      "name: demo-search",
      "version: 1.0.0",
      "description: Demo portal",
      "---",
      "",
      "# Demo",
      "",
      "Example snippet:",
      "```yaml",
      "enabled: true",
      "```",
      "",
    ].join("\n");
    const dir = writePortal(root, "demo-search", { skill: initial });

    const disabled = togglePortal(root, "demo-search", false);
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.changed, true);
    const afterDisable = fs.readFileSync(path.join(dir, "SKILL.md"), "utf8");
    assert.equal(
      afterDisable,
      initial.replace("---\n\n# Demo", "enabled: false\n---\n\n# Demo")
    );

    const enabled = togglePortal(root, "demo-search", true);
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.changed, true);
    const afterEnable = fs.readFileSync(path.join(dir, "SKILL.md"), "utf8");
    assert.equal(
      afterEnable,
      initial.replace("---\n\n# Demo", "enabled: true\n---\n\n# Demo")
    );
    // Body snippet stays untouched.
    assert.match(afterEnable, /```yaml\nenabled: true\n```/);

    // Traversal rejected cleanly.
    assert.throws(() => togglePortal(root, "../demo-search", false), /Invalid portal name/);

    // Preserves BOM and CRLF when flipping an existing enabled key.
    const crlfSkill = "\uFEFF---\r\nname: crlf-search\r\nenabled: true\r\ndescription: CRLF portal\r\n---\r\nBody\r\n";
    const crlfDir = writePortal(root, "crlf-search", { skill: crlfSkill });
    togglePortal(root, "crlf-search", false);
    assert.equal(
      fs.readFileSync(path.join(crlfDir, "SKILL.md"), "utf8"),
      crlfSkill.replace("enabled: true", "enabled: false")
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("scaffoldPortal generates clean zero-dep plugin passing audit and smoke tests", () => {
  const root = makeWorkspace();
  try {
    const created = scaffoldPortal(root, {
      name: "acme-search",
      url: "https://jobs.example.com",
      market: "Global",
    });
    assert.deepEqual(created.files.sort(), [
      "SKILL.md",
      "cli/package.json",
      "cli/src/cli.js",
      "tests/smoke.test.js",
      "url-reference.md",
    ]);

    const audit = auditPortal(created.portalDir);
    assert.equal(audit.safe, true);
    assert.deepEqual(audit.blocked, []);
    assert.deepEqual(audit.warnings, []);
    assert.equal(audit.hasCli, true);

    const cliPath = path.join(created.portalDir, "cli", "src", "cli.js");
    const helpRes = spawnSync(process.execPath, [cliPath, "--help"], { encoding: "utf8" });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /search/);
    assert.match(helpRes.stdout, /detail/);

    const errRes = spawnSync(process.execPath, [cliPath, "search"], { encoding: "utf8" });
    assert.equal(errRes.status, 1);
    assert.equal(errRes.stdout, "");
    const errJson = JSON.parse(errRes.stderr);
    assert.equal(errJson.code, "INVALID_ARGS");

    const notImplRes = spawnSync(process.execPath, [cliPath, "search", "-q", "backend"], {
      encoding: "utf8",
    });
    assert.equal(notImplRes.status, 1);
    assert.equal(notImplRes.stdout, "");
    assert.equal(JSON.parse(notImplRes.stderr).code, "NOT_IMPLEMENTED");

    const smokeRes = spawnSync(
      process.execPath,
      ["--test", path.join(created.portalDir, "tests", "smoke.test.js")],
      { encoding: "utf8" }
    );
    assert.equal(smokeRes.status, 0, smokeRes.stdout + smokeRes.stderr);

    // Refuses overwriting an existing portal.
    assert.throws(
      () => scaffoldPortal(root, { name: "acme-search", url: "https://jobs.example.com" }),
      /already exists/
    );

    // Refuses invalid names and credentialed URLs.
    assert.throws(
      () => scaffoldPortal(root, { name: "../bad-search", url: "https://jobs.example.com" }),
      /Invalid portal name/
    );
    assert.throws(
      () => scaffoldPortal(root, { name: "bad-url-search", url: "https://user:pass@jobs.example.com" }),
      /credentials/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("CLI create, list, audit, disable, and enable work end-to-end", () => {
  const root = makeWorkspace();
  try {
    const createRes = spawnSync(
      process.execPath,
      [
        MANAGER_BIN,
        "create",
        "--root",
        root,
        "--name",
        "campus-search",
        "--url",
        "https://careers.example.edu",
        "--market",
        "University",
      ],
      { encoding: "utf8" }
    );
    assert.equal(createRes.status, 0, createRes.stderr);

    const disableRes = spawnSync(
      process.execPath,
      [MANAGER_BIN, "disable", "--root", root, "--name", "campus-search"],
      { encoding: "utf8" }
    );
    assert.equal(disableRes.status, 0, disableRes.stderr);

    const listRes = spawnSync(
      process.execPath,
      [MANAGER_BIN, "list", "--root", root, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(listRes.status, 0, listRes.stderr);
    const listed = JSON.parse(listRes.stdout);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].enabled, false);

    const auditRes = spawnSync(
      process.execPath,
      [MANAGER_BIN, "audit", "--root", root, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(auditRes.status, 0, auditRes.stderr);
    assert.equal(JSON.parse(auditRes.stdout).ok, true);

    const enableRes = spawnSync(
      process.execPath,
      [MANAGER_BIN, "enable", "--root", root, "--name", "campus-search"],
      { encoding: "utf8" }
    );
    assert.equal(enableRes.status, 0, enableRes.stderr);
    assert.equal(listPortals(root)[0].enabled, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
