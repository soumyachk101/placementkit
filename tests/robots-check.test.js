"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const test = require("node:test");

const {
  BROWSER_UA,
  HONEST_UA,
  MAX_PATH,
  MAX_ROBOTS_BYTES,
  fetchRobots,
  gate,
  hasUndecodableRule,
  isAllowed,
  isPublicIp,
  isRobotsBody,
  matchPattern,
  parseIpLiteral,
  resolvePublicRoute,
} = require("../tools/robots-check");

const SCRIPT = path.resolve(__dirname, "../tools/robots-check.js");

test("isRobotsBody accepts empty/comments/directives and rejects soft-200 HTML/JSON", () => {
  assert.equal(isRobotsBody(""), true);
  assert.equal(isRobotsBody("   \n# just a comment\n"), true);
  assert.equal(isRobotsBody("\uFEFFUser-agent: *\nDisallow: /private\n"), true);
  assert.equal(isRobotsBody("<html><body>403 Forbidden</body></html>"), false);
  assert.equal(isRobotsBody('{"error":"blocked"}'), false);
});

test("hasUndecodableRule flags U+FFFD only on rule lines", () => {
  assert.equal(hasUndecodableRule("# broken \ufffd comment\nUser-agent: *\nAllow: /\n"), false);
  assert.equal(hasUndecodableRule("Sitemap: https://example.com/\ufffd.xml\n"), false);
  assert.equal(hasUndecodableRule("User-agent: *\nDisallow: /caf\ufffd\n"), true);
  assert.equal(hasUndecodableRule("User-agent: *\n\ufffdDisallow: /\n"), true);
});

test("RFC 9309 parsing handles BOM, blank lines, longest-match, Disallow ties, and wildcards", () => {
  const bomAndBlanks = "\uFEFFUser-agent: *\n\nDisallow: /jobs/\n\nAllow: /jobs/public/\n";
  assert.equal(isAllowed(bomAndBlanks, "placementkit-fetch", "/jobs/secret"), false);
  assert.equal(isAllowed(bomAndBlanks, "placementkit-fetch", "/jobs/public/1"), true);

  // Equal length tie -> Disallow wins.
  const tie = "User-agent: *\nAllow: /same\nDisallow: /same\n";
  assert.equal(isAllowed(tie, "*", "/same/page"), false);

  // Percent decoding and $ anchor rules.
  assert.ok(matchPattern("/foo%20bar", "/foo bar") > 0);
  assert.ok(matchPattern("/exact$", "/exact") > 0);
  assert.equal(matchPattern("/exact$", "/exact/more"), -1);
  assert.ok(matchPattern("/a$b", "/a$b/c") > 0);
  assert.equal(matchPattern("/a*a$", "/a"), -1);
  assert.ok(matchPattern("/a*a$", "/aa") > 0);

  // Backtracking resistance on repeated wildcards.
  const evilPattern = `/${"a*".repeat(30)}b$`;
  const start = Date.now();
  assert.equal(matchPattern(evilPattern, `/${"a".repeat(200)}x`), -1);
  assert.ok(Date.now() - start < 200, "wildcard matcher must stay linear");
});

test("SSRF validation blocks internal, embedded, non-global, non-canonical, and non-ASCII hosts", async () => {
  const blockedIps = [
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::10.0.0.1",
    "64:ff9b:1::1",
    "2002:0808:0808::1",
    "2001:db8::1",
    "fc00::1",
    "fd12::1",
    "fe80::1",
    "fec0::1",
    "ff02::1",
  ];
  for (const ip of blockedIps) {
    assert.equal(isPublicIp(ip), false, `expected ${ip} to be blocked`);
  }
  assert.equal(isPublicIp("93.184.216.34"), true);
  assert.equal(isPublicIp("2606:2800:220:1:248:1893:25c8:1946"), true);

  assert.equal(parseIpLiteral("2130706433").address, "127.0.0.1");
  assert.equal(parseIpLiteral("2130706433").canonical, false);
  assert.equal(parseIpLiteral("0x7f.1").address, "127.0.0.1");
  assert.equal(parseIpLiteral("0x08080808").canonical, false);

  for (const badUrl of [
    "http://127.0.0.1/job",
    "http://localhost/job",
    "http://sub.localhost/job",
    "http://2130706433/job",
    "http://0x7f000001/job",
    "http://0x08080808/job",
    "http://0177.0.0.1/job",
    "http://8.8.8.8./job",
    "https://[::ffff:127.0.0.1]/job",
    "https://[64:ff9b::10.0.0.1]/job",
    "https://b\u00fccher.example/job",
    "https://%31%32%37.0.0.1/job",
  ]) {
    await assert.rejects(() => resolvePublicRoute(badUrl), badUrl);
  }

  // Verify DNS pinning returns the checked public IP.
  const route = await resolvePublicRoute("https://example.com/jobs", {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
  });
  const pinnedAll = await new Promise((resolve, reject) => {
    route.pinnedLookup("example.com", { all: true }, (err, res) => (err ? reject(err) : resolve(res)));
  });
  assert.deepEqual(pinnedAll, [{ address: "93.184.216.34", family: 4 }]);
  const pinnedOne = await new Promise((resolve, reject) => {
    route.pinnedLookup("example.com", {}, (err, addr, fam) => (err ? reject(err) : resolve([addr, fam])));
  });
  assert.deepEqual(pinnedOne, ["93.184.216.34", 4]);
});

test("fetchRobots checks redirect hops and enforces redirect cap", async () => {
  const seen = [];
  await assert.rejects(
    () =>
      fetchRobots("https://public.example/robots.txt", HONEST_UA, {
        lookup: async (host) =>
          host === "public.example"
            ? [{ address: "93.184.216.34", family: 4 }]
            : [{ address: "127.0.0.1", family: 4 }],
        requestOnce: async (route) => {
          seen.push(route.hostname);
          return { status: 302, location: "http://internal.example/robots.txt", body: "" };
        },
      }),
    /internal address/
  );
  assert.deepEqual(seen, ["public.example"]);

  await assert.rejects(
    () =>
      fetchRobots("https://public.example/robots.txt", HONEST_UA, {
        lookup: async () => [{ address: "93.184.216.34", family: 4 }],
        requestOnce: async () => ({ status: 302, location: "/loop", body: "" }),
      }),
    /more than 5 redirects/
  );
});

test("gate tries honest UA then browser UA, checks agents politely, and fails closed", async () => {
  const uas = [];
  const resAllow = await gate("https://example.com/jobs/1", {
    fetchRobots: async (_url, ua) => {
      uas.push(ua);
      if (ua === HONEST_UA) return { status: 200, body: "<html>blocked</html>" };
      return { status: 200, body: "User-agent: *\nAllow: /\n" };
    },
  });
  assert.equal(resAllow.code, 0);
  assert.deepEqual(uas, [HONEST_UA, BROWSER_UA]);

  // 404 means no published policy -> allowed.
  const res404 = await gate("https://example.com/jobs/1", {
    fetchRobots: async () => ({ status: 404, body: "" }),
  });
  assert.equal(res404.code, 0);

  // Disallow for Claude-User or placementkit-fetch blocks retry even when * allows.
  for (const agent of ["placementkit-fetch", "Claude-User", "*"]) {
    const blocked = await gate("https://example.com/jobs/1", {
      fetchRobots: async () => ({
        status: 200,
        body: `User-agent: *\nAllow: /\nUser-agent: ${agent}\nDisallow: /jobs/\n`,
      }),
    });
    assert.equal(blocked.code, 1, `expected disallow for ${agent}`);
    assert.ok(blocked.message.includes("DISALLOWED"));
  }

  // Invalid UTF-8 rule line fails closed.
  const badUtf8 = await gate("https://example.com/jobs/1", {
    fetchRobots: async () => ({ status: 200, body: "User-agent: *\nDisallow: /\ufffd\n" }),
  });
  assert.equal(badUtf8.code, 1);
  assert.ok(badUtf8.message.includes("UNCONFIRMED"));

  // Path over 2048 chars fails closed without fetching.
  let called = false;
  const tooLong = await gate(`https://example.com/${"a".repeat(MAX_PATH + 10)}`, {
    fetchRobots: async () => {
      called = true;
      return { status: 404, body: "" };
    },
  });
  assert.equal(tooLong.code, 1);
  assert.equal(called, false);

  // Confirm MAX_ROBOTS_BYTES constant matches RFC 9309 500 KiB limit.
  assert.equal(MAX_ROBOTS_BYTES, 500 * 1024);

  // CLI usage check exits 2.
  const usage = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
  assert.equal(usage.status, 2);
});
