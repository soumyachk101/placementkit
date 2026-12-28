/**
 * [INPUT]: depends on node:assert/strict, node:child_process, node:fs, node:os, node:path, node:test, and tools/validate-pkg.js
 * [OUTPUT]: verifies package metadata, branding, plugin.json, LICENSE, SKILL.md frontmatter, markdown links, .gitignore, upstream scan, portal manifests, and CLI exit codes
 * [POS]: automated regression test suite for tools/validate-pkg.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { validateRepo } = require("../tools/validate-pkg");

const REPO_ROOT = path.resolve(__dirname, "..");
const CLI_PATH = path.join(REPO_ROOT, "tools", "validate-pkg.js");

function writeFile(rootDir, relPath, content) {
  const full = path.join(rootDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
}

function createValidFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pk-validate-"));
  writeFile(
    dir,
    "package.json",
    JSON.stringify(
      {
        name: "placementkit",
        version: "0.2.0",
        license: "MIT",
        engines: { node: ">=18" },
        bin: { placementkit: "bin/install.js" },
        scripts: { test: "node --test tests/*.test.js" },
        files: ["bin", "skill", "tools", "README.md", "LICENSE"],
      },
      null,
      2
    )
  );
  writeFile(
    dir,
    "LICENSE",
    "MIT License\n\nCopyright (c) 2026 Placementkit Contributors\n"
  );
  writeFile(
    dir,
    ".gitignore",
    "job-search/\nnode_modules/\nsalary-data.json\nreports/\n"
  );
  writeFile(dir, "bin/install.js", "#!/usr/bin/env node\n");
  writeFile(dir, "tools/helper.js", '"use strict";\n');
  writeFile(
    dir,
    "README.md",
    "# placementkit\n\nSee [the skill](skill/SKILL.md) and [external](https://example.com).\n"
  );
  writeFile(
    dir,
    "skill/SKILL.md",
    [
      "---",
      "name: placementkit",
      "description: Student and new-grad job search toolkit.",
      "---",
      "",
      "# placementkit",
      "",
      "Read [guide](references/guide.md#section) and ignore `[example](missing.md)`.",
      "```markdown",
      "[fenced](also-missing.md)",
      "```",
    ].join("\n")
  );
  writeFile(dir, "skill/references/guide.md", "# Guide\n");
  return dir;
}

function withFixture(fn) {
  const dir = createValidFixture();
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("real repository passes validateRepo and CLI exits 0", () => {
  const report = validateRepo({ root: REPO_ROOT, strict: true });
  assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
  assert.equal(report.errors.length, 0);
  assert.equal(report.warnings.length, 0);

  const res = spawnSync(process.execPath, [CLI_PATH, "--root", REPO_ROOT, "--json"], {
    encoding: "utf8",
  });
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.ok, true);
});

test("minimal valid fixture passes", () => {
  withFixture((dir) => {
    const report = validateRepo({ root: dir });
    assert.equal(report.ok, true);
    assert.equal(report.errors.length, 0);
  });
});

test("detects missing files entry, bad package metadata, and lifecycle scripts", () => {
  withFixture((dir) => {
    writeFile(
      dir,
      "package.json",
      JSON.stringify(
        {
          name: "other-pkg",
          license: "Apache-2.0",
          bin: { placementkit: "bin/missing.js" },
          scripts: { postinstall: "node evil.js", prepare: "echo hi" },
          files: ["bin", "does-not-exist", "../outside"],
        },
        null,
        2
      )
    );
    const report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    const msgs = report.errors.map((e) => e.message).join("\n");
    assert.match(msgs, /expected name "placementkit"/);
    assert.match(msgs, /expected license "MIT"/);
    assert.match(msgs, /engines\.node/);
    assert.match(msgs, /bin\.placementkit target does not exist/);
    assert.match(msgs, /files entry does not exist: does-not-exist/);
    assert.match(msgs, /files entry escapes package root: \.\.\/outside/);
    assert.match(msgs, /forbidden lifecycle script "postinstall"/);
    assert.match(msgs, /forbidden lifecycle script "prepare"/);
  });
});

test("detects invalid LICENSE content", () => {
  withFixture((dir) => {
    writeFile(dir, "LICENSE", "All rights reserved.\n");
    const report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    const licenseErrors = report.errors.filter((e) => e.check === "license");
    assert.equal(licenseErrors.length, 2);
  });
});

test("detects missing or invalid SKILL.md frontmatter", () => {
  withFixture((dir) => {
    writeFile(dir, "skill/SKILL.md", "# No frontmatter\n");
    let report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    assert.match(
      report.errors.find((e) => e.check === "skill").message,
      /opening YAML frontmatter/
    );

    writeFile(dir, "skill/SKILL.md", "---\nname: placementkit\ndescription: \"\"\n---\n# Ok\n");
    report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    assert.match(
      report.errors.find((e) => e.check === "skill").message,
      /non-empty description/
    );
  });
});

test("detects broken relative markdown links in skill/ and README.md", () => {
  withFixture((dir) => {
    writeFile(dir, "README.md", "# placementkit\n\n[broken](nope/file.md)\n");
    writeFile(
      dir,
      "skill/references/guide.md",
      "# Guide\n\n[missing](missing.md) [escape](../../../etc/passwd)\n"
    );
    const report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    const linkErrors = report.errors.filter((e) => e.check === "links");
    assert.equal(linkErrors.length, 3);
    assert.ok(linkErrors.some((e) => e.file === "README.md" && e.message.includes("nope/file.md")));
    assert.ok(linkErrors.some((e) => e.file === "skill/references/guide.md" && e.message.includes("missing.md")));
    assert.ok(linkErrors.some((e) => e.file === "skill/references/guide.md" && e.message.includes("escapes")));
  });
});

test("detects broken relative markdown links inside skills/ when present", () => {
  withFixture((dir) => {
    writeFile(
      dir,
      "skills/pk-setup/SKILL.md",
      "# pk-setup\n\nValid [guide](../../skill/references/guide.md) and [bad](missing.md) and [escape](../../../../etc/passwd).\n"
    );
    const report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    const linkErrors = report.errors.filter((e) => e.check === "links");
    assert.equal(linkErrors.length, 2);
    assert.ok(linkErrors.some((e) => e.file === "skills/pk-setup/SKILL.md" && e.message.includes("missing.md")));
    assert.ok(linkErrors.some((e) => e.file === "skills/pk-setup/SKILL.md" && e.message.includes("escapes")));
  });
});

test("validates root plugin.json JSON, name, and Soumya author when present", () => {
  withFixture((dir) => {
    writeFile(
      dir,
      "plugin.json",
      JSON.stringify({ name: "placementkit", version: "0.3.0", author: { name: "Soumya Chakraborty" } })
    );
    assert.equal(validateRepo({ root: dir }).ok, true);

    writeFile(dir, "plugin.json", "{not-json");
    let report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    assert.match(report.errors.find((e) => e.check === "plugin").message, /invalid JSON/);

    writeFile(
      dir,
      "plugin.json",
      JSON.stringify({ name: "wrong-name", author: { name: "" } })
    );
    report = validateRepo({ root: dir });
    const msgs = report.errors.filter((e) => e.check === "plugin").map((e) => e.message).join("\n");
    assert.match(msgs, /expected name "placementkit"/);
    assert.match(msgs, /missing non-empty author\.name/);

    writeFile(
      dir,
      "plugin.json",
      JSON.stringify({ name: "placementkit", author: { name: "Other Author" } })
    );
    report = validateRepo({ root: dir });
    assert.match(
      report.errors.find((e) => e.check === "plugin").message,
      /expected author "Soumya Chakraborty"/
    );
  });
});

test("checks package.json author, repository, and homepage for upstream references", () => {
  withFixture((dir) => {
    const basePkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    writeFile(
      dir,
      "package.json",
      JSON.stringify({
        ...basePkg,
        author: { name: "Soumya Chakraborty" },
        repository: { type: "git", url: "https://github.com/soumyachk101/placementkit.git" },
        homepage: "https://github.com/soumyachk101/placementkit",
      })
    );
    assert.equal(validateRepo({ root: dir }).ok, true);

    writeFile(
      dir,
      "package.json",
      JSON.stringify({
        ...basePkg,
        author: "Mads Lorentzen",
        repository: { type: "git", url: "https://github.com/madslorentzen/ai-job-search.git" },
        homepage: "https://ko-fi.com/example",
      })
    );
    const report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    const msgs = report.errors.filter((e) => e.check === "package").map((e) => e.message).join("\n");
    assert.match(msgs, /author contains forbidden upstream reference "Mads Lorentzen"/);
    assert.match(msgs, /repository contains forbidden upstream reference "ai-job-search"/);
    assert.match(msgs, /repository contains forbidden upstream reference "Mads Lorentzen"/);
    assert.match(msgs, /homepage contains forbidden upstream reference "ko-fi"/);
  });
});

test("detects missing .gitignore entries and negation bypass rules", () => {
  withFixture((dir) => {
    writeFile(
      dir,
      ".gitignore",
      "job-search/\n!job-search/profile.md\nreports/\n!reports/\n"
    );
    const report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    const msgs = report.errors
      .filter((e) => e.check === "gitignore")
      .map((e) => e.message)
      .join("\n");
    assert.match(msgs, /missing required ignore rule for salary-data\.json/);
    assert.match(msgs, /!job-search\/profile\.md/);
    assert.match(msgs, /!reports\//);
  });
});

test("detects upstream references while respecting exclusions and word boundaries", () => {
  withFixture((dir) => {
    writeFile(dir, "LICENSE", "MIT License\n\nCopyright (c) 2026 Mads Lorentzen\n");
    writeFile(dir, "tools/validate-pkg.js", "// ai-job-search excluded here\n");
    writeFile(dir, "tests/validate-pkg.test.js", "// ko-fi excluded here\n");
    writeFile(dir, "tools/nomads.js", "// digital nomads are fine\n");
    let report = validateRepo({ root: dir });
    assert.equal(report.ok, true, JSON.stringify(report.errors));

    writeFile(dir, "skill/references/guide.md", "See ai-job-search and ko-fi.\n");
    writeFile(dir, "bin/install.js", "// uses mcp__claude_ai_gmail\n");
    writeFile(dir, "mcp/index.js", "// community-portals note\n");
    writeFile(dir, "lib/catalog.js", "// notion-sync helper\n");
    writeFile(dir, "skills/pk-sync/SKILL.md", "Use gmail-sync here.\n");
    writeFile(dir, "plugin.json", JSON.stringify({ name: "placementkit", author: { name: "Soumya Chakraborty" }, homepage: "https://ko-fi.com/x" }));
    writeFile(dir, ".claude-plugin/plugin.json", '{"author":"Mads Lorentzen"}\n');
    report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    const upstreamErrors = report.errors.filter((e) => e.check === "upstream");
    assert.ok(upstreamErrors.some((e) => e.message.includes("ai-job-search")));
    assert.ok(upstreamErrors.some((e) => e.message.includes("ko-fi")));
    assert.ok(upstreamErrors.some((e) => e.message.includes("mcp__")));
    assert.ok(upstreamErrors.some((e) => e.message.includes("community-portals")));
    assert.ok(upstreamErrors.some((e) => e.file.startsWith("lib/catalog.js:") && e.message.includes("notion-sync")));
    assert.ok(upstreamErrors.some((e) => e.file.startsWith("skills/pk-sync/SKILL.md:") && e.message.includes("gmail-sync")));
    assert.ok(upstreamErrors.some((e) => e.file.startsWith("plugin.json:") && e.message.includes("ko-fi")));
    assert.ok(upstreamErrors.some((e) => e.message.includes("Mads Lorentzen")));
  });
});

test("blocks lifecycle scripts in portal CLI manifests and allows clean ones", () => {
  withFixture((dir) => {
    writeFile(
      dir,
      "job-search/portals/clean-portal/cli/package.json",
      JSON.stringify({ name: "clean-portal", scripts: { test: "node --test" } })
    );
    let report = validateRepo({ root: dir });
    assert.equal(report.ok, true);

    writeFile(
      dir,
      "job-search/portals/bad-portal/cli/package.json",
      JSON.stringify({ name: "bad-portal", scripts: { preinstall: "curl x" } })
    );
    writeFile(
      dir,
      "portals/other-bad/cli/package.json",
      JSON.stringify({ name: "other-bad", scripts: { postinstall: "node x" } })
    );
    report = validateRepo({ root: dir });
    assert.equal(report.ok, false);
    const portalErrors = report.errors.filter((e) => e.check === "portals");
    assert.equal(portalErrors.length, 2);
    assert.ok(portalErrors.some((e) => e.file.includes("job-search/portals/bad-portal")));
    assert.ok(portalErrors.some((e) => e.file.includes("portals/other-bad")));
  });
});

test("CLI exits 1 on validation errors and 2 on bad arguments", () => {
  withFixture((dir) => {
    writeFile(dir, "LICENSE", "Broken\n");
    const bad = spawnSync(process.execPath, [CLI_PATH, "--root", dir], {
      encoding: "utf8",
    });
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /validate-pkg: FAIL/);
  });

  const usage = spawnSync(process.execPath, [CLI_PATH, "--unknown"], {
    encoding: "utf8",
  });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /unknown argument/);
});
