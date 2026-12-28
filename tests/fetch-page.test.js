"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const zlib = require("node:zlib");

const {
  defaultOutPath,
  fetchPage,
  stripTags,
  validateOutPath,
} = require("../tools/fetch-page");
const { decodePage } = require("../tools/posting-guard");
const { BROWSER_UA } = require("../tools/robots-check");

const SCRIPT = path.resolve(__dirname, "../tools/fetch-page.js");
const REPO_ROOT = path.resolve(__dirname, "..");

function startLocalServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function loopbackResolver(port) {
  return async (rawUrl) => {
    const url = new URL(rawUrl);
    return {
      url,
      hostname: "127.0.0.1",
      port,
      protocol: "http:",
      addresses: ["127.0.0.1"],
      pinnedLookup: (_host, opts, cb) => {
        const callback = typeof opts === "function" ? opts : cb;
        if (typeof opts === "object" && opts !== null && opts.all) {
          process.nextTick(() => callback(null, [{ address: "127.0.0.1", family: 4 }]));
        } else {
          process.nextTick(() => callback(null, "127.0.0.1", 4));
        }
      },
    };
  };
}

test("stripTags removes comments and dropped blocks (even unterminated) and decodes entities", () => {
  const html =
    "<!-- note --><script>bad()</script><p>Hello &amp; welcome</p><template><p>unclosed";
  assert.equal(stripTags(html, 50), "Hello & welcome");
  assert.equal(stripTags("<p>abcdef</p>", 3), "abc");
});

test("validateOutPath enforces temp dir outside repo/cwd and rejects repo symlinks", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pk-fetch-"));
  try {
    assert.equal(validateOutPath(path.join(tmpDir, "ok.html")).ok, true);
    assert.equal(validateOutPath(defaultOutPath("https://example.com/a")).ok, true);
    assert.equal(validateOutPath(path.join(REPO_ROOT, "out.html")).ok, false);
    assert.equal(validateOutPath(path.join(process.cwd(), "out.html")).ok, false);
    assert.equal(validateOutPath(path.join(os.homedir(), "out.html")).ok, false);

    const badLink = path.join(tmpDir, "sym.html");
    fs.symlinkSync(path.join(REPO_ROOT, "never.html"), badLink);
    assert.equal(validateOutPath(badLink).ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("fetchPage performs GET with browser headers and decompresses gzip, deflate, and brotli", async () => {
  const seen = [];
  const { server, port } = await startLocalServer((req, res) => {
    seen.push({ method: req.method, ua: req.headers["user-agent"], url: req.url });
    const body = Buffer.from("<p>Job posting OK</p>", "utf8");
    if (req.url === "/gzip") {
      res.writeHead(200, { "Content-Encoding": "gzip" });
      res.end(zlib.gzipSync(body));
    } else if (req.url === "/deflate") {
      res.writeHead(200, { "Content-Encoding": "deflate" });
      res.end(zlib.deflateSync(body));
    } else if (req.url === "/br") {
      res.writeHead(200, { "Content-Encoding": "br" });
      res.end(zlib.brotliCompressSync(body));
    } else if (req.url === "/bomb") {
      res.writeHead(200, { "Content-Encoding": "gzip" });
      res.end(zlib.gzipSync(Buffer.alloc(20_000, 0x41)));
    } else if (req.url === "/bad-enc") {
      res.writeHead(200, { "Content-Encoding": "bogus" });
      res.end("x");
    } else if (req.url === "/win1252") {
      res.writeHead(200, { "Content-Type": "text/html; charset=windows-1252" });
      res.end(Buffer.concat([Buffer.from('<meta charset="windows-1252"><p>caf'), Buffer.from([0xe9]), Buffer.from("</p>")]));
    } else if (req.url === "/slow") {
      res.writeHead(200);
      // Intentionally never ends to test timeout.
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  try {
    const opts = {
      gateFn: async () => ({ code: 0, message: "ALLOWED" }),
      resolveRoute: loopbackResolver(port),
      maxBytes: 4096,
    };
    for (const ep of ["/gzip", "/deflate", "/br"]) {
      const result = await fetchPage(`http://example.test${ep}`, opts);
      assert.equal(result.refused, false);
      assert.equal(result.status, 200);
      assert.equal(result.body.toString("utf8"), "<p>Job posting OK</p>");
    }
    assert.ok(seen.every((s) => s.method === "GET" && s.ua === BROWSER_UA));

    await assert.rejects(
      () => fetchPage("http://example.test/bomb", opts),
      /exceeds 4096 bytes after decompression/
    );
    await assert.rejects(
      () => fetchPage("http://example.test/bad-enc", opts),
      /unsupported content-encoding/
    );

    const legacy = await fetchPage("http://example.test/win1252", opts);
    assert.ok(stripTags(decodePage(legacy.body), 200).includes("caf\u00e9"));

    await assert.rejects(
      () => fetchPage("http://example.test/slow", { ...opts, timeoutMs: 150 }),
      /time limit/
    );
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test("fetchPage checks robots before every redirect hop and caps redirects", async () => {
  const gatedUrls = [];
  const fetchedUrls = [];
  const fakeRoute = async (rawUrl) => ({ url: new URL(rawUrl), hostname: "example.test" });

  // Redirect to a robots-disallowed target never invokes requestOnce for that hop.
  const refused = await fetchPage("http://example.test/start", {
    gateFn: async (url) => {
      gatedUrls.push(url);
      if (url.endsWith("/blocked")) return { code: 1, message: "DISALLOWED for *" };
      return { code: 0, message: "ALLOWED" };
    },
    resolveRoute: fakeRoute,
    requestOnce: async (route) => {
      fetchedUrls.push(route.url.toString());
      return { status: 302, location: "/blocked", body: Buffer.alloc(0) };
    },
  });
  assert.equal(refused.refused, true);
  assert.deepEqual(gatedUrls, ["http://example.test/start", "http://example.test/blocked"]);
  assert.deepEqual(fetchedUrls, ["http://example.test/start"]);

  // Redirect to non-http scheme is rejected.
  await assert.rejects(
    () =>
      fetchPage("http://example.test/start", {
        gateFn: async () => ({ code: 0, message: "ALLOWED" }),
        resolveRoute: fakeRoute,
        requestOnce: async () => ({ status: 302, location: "file:///etc/passwd", body: Buffer.alloc(0) }),
      }),
    /not http\(s\)/
  );

  // Redirect loop stops at 5 redirects.
  await assert.rejects(
    () =>
      fetchPage("http://example.test/loop", {
        gateFn: async () => ({ code: 0, message: "ALLOWED" }),
        resolveRoute: fakeRoute,
        requestOnce: async () => ({ status: 301, location: "/loop", body: Buffer.alloc(0) }),
      }),
    /more than 5 redirects/
  );
});

test("CLI rejects invalid scheme, bad flags, and unsafe --out paths with exit 2", () => {
  const nonHttp = spawnSync(process.execPath, [SCRIPT, "file:///etc/passwd"], { encoding: "utf8" });
  assert.equal(nonHttp.status, 2);

  const badFlag = spawnSync(process.execPath, [SCRIPT, "https://example.com", "--post"], { encoding: "utf8" });
  assert.equal(badFlag.status, 2);

  const badChars = spawnSync(process.execPath, [SCRIPT, "https://example.com", "--max-chars", "0"], {
    encoding: "utf8",
  });
  assert.equal(badChars.status, 2);

  const badOut = spawnSync(
    process.execPath,
    [SCRIPT, "https://example.com", "--out", path.join(REPO_ROOT, "escape.html")],
    { encoding: "utf8" }
  );
  assert.equal(badOut.status, 2);
});
