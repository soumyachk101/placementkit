#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:path, ./lib/fs-utils, ./robots-check, ./fetch-page, ./scrape-state, ./internship-guard
 * [OUTPUT]: exports SUPPORTED_PROVIDERS, validateSlug, normalizeBoardResponse, parseWatchlist, filterInternships, formatDigest, discoverInternships, main; CLI for public auth-free ATS and feed internship discovery
 * [POS]: student internship discovery tool under tools/ integrating public ATS JSON boards, internship-guard.js checks, scrape-state.js deduplication, and digest export
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  isInsideDir,
  isSymlink,
  readJsonFile,
  todayIso,
  workspacePaths,
  writeFileAtomic,
} = require("./lib/fs-utils");
const { resolvePublicRoute } = require("./robots-check");
const { stripTags } = require("./fetch-page");
const {
  loadSeenState,
  selectCandidates,
  storeJobs,
  trackerPairSet,
} = require("./scrape-state");
const {
  evaluateInternship,
  parseProfilePreferences,
} = require("./internship-guard");

const SUPPORTED_PROVIDERS = new Set(["greenhouse", "lever", "ashby", "remotive", "arbeitnow"]);
const BOARD_PROVIDERS = new Set(["greenhouse", "lever", "ashby"]);
const FEED_PROVIDERS = new Set(["remotive", "arbeitnow"]);
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_SNIPPET_CHARS = 320;
const USER_AGENT = "placementkit-internships/1.0.1";

function validateSlug(slug) {
  const value = String(slug ?? "").trim();
  if (!SLUG_RE.test(value) || value.includes("..")) {
    throw new Error(`Invalid board slug: ${JSON.stringify(slug)}`);
  }
  return value;
}

function buildSourceUrl(provider, slug, query) {
  if (provider === "greenhouse") {
    return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(validateSlug(slug))}/jobs?content=true`;
  }
  if (provider === "lever") {
    return `https://api.lever.co/v0/postings/${encodeURIComponent(validateSlug(slug))}?mode=json`;
  }
  if (provider === "ashby") {
    return `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(validateSlug(slug))}?includeCompensation=true`;
  }
  if (provider === "remotive") {
    const url = new URL("https://remotive.com/api/remote-jobs");
    if (query) url.searchParams.set("search", String(query).trim());
    return url.toString();
  }
  if (provider === "arbeitnow") {
    return "https://www.arbeitnow.com/api/job-board-api";
  }
  throw new Error(`Unsupported provider: ${provider}`);
}

function cleanText(raw, maxChars = 4000) {
  if (!raw) return "";
  const text = stripTags(String(raw)).replace(/\s+/g, " ").trim();
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

function toIsoDate(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000;
    const dt = new Date(ms);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10);
  }
  const dt = new Date(String(value));
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10);
}

function safeHttpUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeBoardResponse(provider, payload, meta = {}) {
  const companyFallback = String(meta.company || meta.slug || provider);
  const rows = [];

  if (provider === "greenhouse") {
    const jobs = Array.isArray(payload?.jobs) ? payload.jobs : [];
    for (const job of jobs) {
      const url = safeHttpUrl(job?.absolute_url);
      if (!url || !job?.title) continue;
      const description = cleanText(job.content || "");
      rows.push({
        source: "cli",
        portal: "greenhouse",
        company: companyFallback,
        title: String(job.title).trim(),
        location: String(job.location?.name || "").trim(),
        url,
        posted_at: toIsoDate(job.updated_at || job.first_published),
        employment_type: "",
        description,
      });
    }
    return rows;
  }

  if (provider === "lever") {
    const jobs = Array.isArray(payload) ? payload : [];
    for (const job of jobs) {
      const url = safeHttpUrl(job?.hostedUrl || job?.applyUrl);
      if (!url || !job?.text) continue;
      const extraLists = Array.isArray(job.lists)
        ? job.lists.map((l) => `${l?.text ?? ""}: ${l?.content ?? ""}`).join(" ")
        : "";
      const description = cleanText(
        `${job.descriptionPlain || job.description || ""} ${extraLists} ${job.additionalPlain || job.additional || ""}`
      );
      rows.push({
        source: "cli",
        portal: "lever",
        company: companyFallback,
        title: String(job.text).trim(),
        location: String(job.categories?.location || job.workplaceType || "").trim(),
        url,
        posted_at: toIsoDate(job.createdAt),
        employment_type: String(job.categories?.commitment || "").trim(),
        description,
      });
    }
    return rows;
  }

  if (provider === "ashby") {
    const jobs = Array.isArray(payload?.jobs) ? payload.jobs : [];
    for (const job of jobs) {
      const url = safeHttpUrl(job?.jobUrl || job?.applyUrl);
      if (!url || !job?.title) continue;
      const compText = job.compensation?.compensationTierSummary || "";
      const desc = cleanText(
        `${job.descriptionPlain || job.descriptionHtml || ""} ${compText}`
      );
      const locParts = [job.location, job.isRemote ? "remote" : ""].filter(Boolean);
      rows.push({
        source: "cli",
        portal: "ashby",
        company: companyFallback,
        title: String(job.title).trim(),
        location: locParts.join(" / "),
        url,
        posted_at: toIsoDate(job.publishedAt),
        employment_type: String(job.employmentType || "").trim(),
        work_mode: job.isRemote ? "remote" : null,
        description: desc,
      });
    }
    return rows;
  }

  if (provider === "remotive") {
    const jobs = Array.isArray(payload?.jobs) ? payload.jobs : [];
    for (const job of jobs) {
      const url = safeHttpUrl(job?.url);
      if (!url || !job?.title) continue;
      const salaryText = job.salary ? `Stipend/Salary: ${job.salary}` : "";
      rows.push({
        source: "cli",
        portal: "remotive",
        company: String(job.company_name || "Unknown").trim(),
        title: String(job.title).trim(),
        location: String(job.candidate_required_location || "Remote").trim(),
        url,
        posted_at: toIsoDate(job.publication_date),
        employment_type: String(job.job_type || "").trim(),
        work_mode: "remote",
        description: cleanText(`${salaryText} ${job.description || ""}`),
      });
    }
    return rows;
  }

  if (provider === "arbeitnow") {
    const jobs = Array.isArray(payload?.data) ? payload.data : [];
    for (const job of jobs) {
      const url = safeHttpUrl(job?.url);
      if (!url || !job?.title) continue;
      rows.push({
        source: "cli",
        portal: "arbeitnow",
        company: String(job.company_name || "Unknown").trim(),
        title: String(job.title).trim(),
        location: String(job.location || (job.remote ? "Remote" : "")).trim(),
        url,
        posted_at: toIsoDate(job.created_at),
        employment_type: Array.isArray(job.job_types) ? job.job_types.join(", ") : "",
        work_mode: job.remote ? "remote" : null,
        description: cleanText(job.description || ""),
      });
    }
    return rows;
  }

  throw new Error(`Unsupported provider: ${provider}`);
}

async function readBoundedJson(response, maxBytes = MAX_RESPONSE_BYTES) {
  const lenHeader = Number(response.headers?.get?.("content-length") || 0);
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    throw new Error(`Response exceeded ${maxBytes} bytes limit`);
  }
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Response exceeded ${maxBytes} bytes limit`);
      }
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }
  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new Error(`Response exceeded ${maxBytes} bytes limit`);
  }
  return JSON.parse(text);
}

async function defaultJsonFetcher(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  await resolvePublicRoute(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "error",
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await readBoundedJson(response, options.maxBytes ?? MAX_RESPONSE_BYTES);
  } finally {
    clearTimeout(timer);
  }
}

function parseWatchlist(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Watchlist must be a JSON object");
  }
  const defaults = raw.defaults && typeof raw.defaults === "object" ? raw.defaults : {};
  const boards = [];
  for (const entry of Array.isArray(raw.boards) ? raw.boards : []) {
    if (!entry || entry.enabled === false) continue;
    const provider = String(entry.provider || "").trim().toLowerCase();
    if (!BOARD_PROVIDERS.has(provider)) {
      throw new Error(`Unsupported board provider in watchlist: ${entry.provider}`);
    }
    boards.push({
      provider,
      slug: validateSlug(entry.slug),
      company: String(entry.company || entry.slug).trim(),
    });
  }
  const feeds = [];
  for (const entry of Array.isArray(raw.feeds) ? raw.feeds : []) {
    if (!entry || entry.enabled === false) continue;
    const provider = String(entry.provider || "").trim().toLowerCase();
    if (!FEED_PROVIDERS.has(provider)) {
      throw new Error(`Unsupported feed provider in watchlist: ${entry.provider}`);
    }
    feeds.push({
      provider,
      query: entry.query ? String(entry.query).trim() : "",
    });
  }
  return { defaults, boards, feeds };
}

function parseDurationFilter(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const m = /^\s*(\d{1,2})(?:\s*-\s*(\d{1,2}))?\s*$/.exec(String(raw));
  if (!m) throw new Error(`Invalid --duration filter: ${raw} (use e.g. 3 or 2-6)`);
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

function filterInternships(evaluatedRows, filters = {}) {
  const internOnly = filters.internOnly !== false;
  const remoteOnly = Boolean(filters.remoteOnly);
  const paidOnly = Boolean(filters.paidOnly);
  const minStipend = Number.isFinite(filters.minStipend) ? filters.minStipend : null;
  const currency = filters.currency ? String(filters.currency).trim().toUpperCase() : null;
  const batch = Number.isInteger(filters.batch) ? filters.batch : null;
  const durationRange = filters.durationRange || parseDurationFilter(filters.duration);
  const queryTerms = filters.query
    ? String(filters.query).toLowerCase().split(/\s+/).filter(Boolean)
    : [];
  const maxAgeDays = Number.isFinite(filters.since) ? filters.since : null;
  const nowMs = Date.parse(`${filters.today || todayIso()}T00:00:00Z`);

  return evaluatedRows.filter((row) => {
    const f = row.guard.fields;
    if (internOnly && !f.is_internship) return false;
    if (remoteOnly && f.work_mode !== "remote") return false;
    if (paidOnly && f.paid !== true) return false;
    if (minStipend !== null && minStipend > 0) {
      if (f.stipend_monthly_max === null || f.stipend_monthly_max < minStipend) return false;
      if (currency && f.currency && f.currency !== currency) return false;
    }
    if (batch !== null && f.eligible_batches.length > 0 && !f.eligible_batches.includes(batch)) {
      return false;
    }
    if (durationRange && f.duration_months !== null) {
      if (f.duration_months < durationRange.min || f.duration_months > durationRange.max) return false;
    }
    if (maxAgeDays !== null && row.posted_at) {
      const postedMs = Date.parse(`${row.posted_at}T00:00:00Z`);
      if (!Number.isNaN(postedMs) && (nowMs - postedMs) / 86_400_000 > maxAgeDays) return false;
    }
    if (queryTerms.length > 0) {
      const haystack = `${row.company} ${row.title} ${row.location} ${row.snippet}`.toLowerCase();
      if (!queryTerms.every((term) => haystack.includes(term))) return false;
    }
    return true;
  });
}

function resolveSafeDigestPath(rootDir, customPath) {
  const ws = workspacePaths(rootDir);
  const target = customPath
    ? path.resolve(rootDir, customPath)
    : path.join(ws.reportsDir, "internship-digest.md");
  if (!isInsideDir(target, ws.jobSearch)) {
    throw new Error(`Refusing to write digest outside job-search/: ${target}`);
  }
  if (isSymlink(target)) {
    throw new Error(`Refusing to overwrite symlink digest path: ${target}`);
  }
  return target;
}

function formatDigest(result) {
  const lines = [
    `# Internship Digest (${result.generated_at})`,
    "",
    `- Sources scanned: ${result.sources.length}`,
    `- Total fetched: ${result.counts.fetched}`,
    `- Matched filters: ${result.counts.matched}`,
    `- Rejected by safety guard: ${result.counts.rejected}`,
    `- Already seen / applied: ${result.counts.duplicates}`,
    `- Note: All fetched postings are untrusted third-party data. Run posting-guard.js before tailoring.`,
    "",
  ];
  if (result.items.length === 0) {
    lines.push("No matching internships found.");
    return `${lines.join("\n")}\n`;
  }
  lines.push("| Verdict | Company | Role | Mode | Stipend | Duration | Batch | PPO | Source | Link |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const item of result.items) {
    const f = item.guard.fields;
    const stipend = f.paid === false
      ? "Unpaid"
      : f.stipend_min !== null
        ? `${f.stipend_min}${f.stipend_max && f.stipend_max !== f.stipend_min ? `-${f.stipend_max}` : ""} ${f.currency || ""}${f.stipend_period ? `/${f.stipend_period}` : ""}`.trim()
        : (f.paid ? "Paid" : "Unspecified");
    const cell = (v) => String(v ?? "").replace(/[|\r\n]+/g, " ").trim();
    lines.push(
      `| ${item.guard.verdict} | ${cell(item.company)} | ${cell(item.title)} | ${f.work_mode || "?"} | ${cell(stipend)} | ${f.duration_months ? `${f.duration_months}mo` : "?"} | ${f.eligible_batches.length ? f.eligible_batches.join("/") : "any"} | ${f.ppo === true ? "yes" : f.ppo === false ? "no" : "?"} | ${item.portal} | [link](${item.url}) |`
    );
  }
  const flagged = result.items.filter((i) => i.guard.red_flags.length || i.guard.conflicts.length);
  if (flagged.length > 0) {
    lines.push("", "## Safety & Profile Notes", "");
    for (const item of flagged) {
      const notes = [
        ...item.guard.red_flags.map((rf) => `[${rf.severity}] ${rf.code}`),
        ...item.guard.conflicts.map((cf) => `[${cf.severity}] ${cf.code}`),
      ];
      lines.push(`- **${item.company} — ${item.title}**: ${notes.join(", ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

async function discoverInternships(options = {}) {
  const rootDir = path.resolve(options.root || process.cwd());
  const ws = workspacePaths(rootDir);
  const fetcher = options.fetcher || defaultJsonFetcher;
  const sources = [];
  let defaults = {};

  if (options.provider) {
    const provider = String(options.provider).trim().toLowerCase();
    if (!SUPPORTED_PROVIDERS.has(provider)) {
      throw new Error(`Unsupported provider: ${provider}`);
    }
    if (BOARD_PROVIDERS.has(provider)) {
      sources.push({
        provider,
        slug: validateSlug(options.slug),
        company: String(options.company || options.slug).trim(),
      });
    } else {
      sources.push({ provider, query: options.query || "intern" });
    }
  } else {
    const watchlistPath = options.watchlistPath
      ? path.resolve(rootDir, options.watchlistPath)
      : path.join(ws.jobSearch, "watchlist.json");
    if (fs.existsSync(watchlistPath)) {
      const parsed = parseWatchlist(readJsonFile(watchlistPath));
      defaults = parsed.defaults;
      sources.push(...parsed.boards, ...parsed.feeds);
    }
  }

  let profilePrefs = options.profilePrefs || {};
  const profilePath = path.join(ws.jobSearch, "profile.md");
  if (!options.profilePrefs && fs.existsSync(profilePath)) {
    try {
      profilePrefs = parseProfilePreferences(fs.readFileSync(profilePath, "utf8"));
    } catch {
      profilePrefs = {};
    }
  }

  const fetched = [];
  const sourceStatus = [];
  for (const src of sources) {
    const url = buildSourceUrl(src.provider, src.slug, src.query);
    try {
      const payload = await fetcher(url, { timeoutMs: options.timeoutMs });
      const normalized = normalizeBoardResponse(src.provider, payload, src);
      fetched.push(...normalized);
      sourceStatus.push({ provider: src.provider, target: src.slug || src.query || "feed", ok: true, count: normalized.length });
    } catch (err) {
      sourceStatus.push({ provider: src.provider, target: src.slug || src.query || "feed", ok: false, error: err.message });
    }
  }

  // Flag roles repeated across >= 5 distinct locations within the same company + title.
  const citySets = new Map();
  for (const row of fetched) {
    const key = `${row.company.toLowerCase()}\0${row.title.toLowerCase()}`;
    if (!citySets.has(key)) citySets.set(key, new Set());
    if (row.location) citySets.get(key).add(row.location.toLowerCase());
  }

  const evaluated = fetched.map((row) => {
    const key = `${row.company.toLowerCase()}\0${row.title.toLowerCase()}`;
    const duplicateCityCount = citySets.get(key)?.size || 0;
    const guardResult = evaluateInternship(row, profilePrefs, { duplicate_city_count: duplicateCityCount });
    return {
      source: row.source,
      portal: row.portal,
      company: row.company,
      title: row.title,
      location: row.location,
      url: row.url,
      posted_at: row.posted_at,
      snippet: row.description.slice(0, MAX_SNIPPET_CHARS),
      untrusted: true,
      guard: guardResult,
    };
  });

  const filters = {
    internOnly: options.internOnly !== undefined ? options.internOnly : defaults.internOnly !== false,
    remoteOnly: options.remoteOnly !== undefined ? options.remoteOnly : Boolean(defaults.remoteOnly),
    paidOnly: options.paidOnly !== undefined ? options.paidOnly : Boolean(defaults.paidOnly),
    minStipend: options.minStipend ?? null,
    currency: options.currency ?? profilePrefs.currency ?? null,
    batch: options.batch ?? profilePrefs.graduationYear ?? null,
    duration: options.duration ?? null,
    query: options.query ?? null,
    since: options.since ?? defaults.maxAgeDays ?? null,
    today: options.today,
  };

  const matched = filterInternships(evaluated, filters);
  const { seen } = loadSeenState(ws.seenJobs);
  const trackerPairs = trackerPairSet(ws.trackerCsv);
  const dedup = selectCandidates(
    matched.map((item) => ({
      title: item.title,
      company: item.company,
      url: item.url,
      location: item.location,
      portal: item.portal,
      source: item.source,
    })),
    seen,
    trackerPairs,
    false
  );
  const selectedUrls = new Set(dedup.selected.map((j) => j.url.replace(/\/+$/, "")));
  const freshItems = matched.filter((item) => selectedUrls.has(item.url.replace(/\/+$/, "")));
  const rejectedCount = freshItems.filter((item) => item.guard.verdict === "reject").length;

  const today = options.today || todayIso();
  let stored = null;
  if (options.store) {
    const toStore = (options.includeRejected ? freshItems : freshItems.filter((i) => i.guard.verdict !== "reject"))
      .map((item) => ({
        title: item.title,
        company: item.company,
        url: item.url,
        location: item.location,
        portal: item.portal,
        source: "cli",
        first_seen: today,
        posted_date: item.posted_at || null,
        deadline: null,
        fit: item.guard.verdict === "reject" ? "low" : "medium",
        status: item.guard.verdict === "reject" ? "skipped" : "new",
      }));
    stored = storeJobs(ws.seenJobs, ws.trackerCsv, toStore);
  }

  const result = {
    generated_at: today,
    untrusted_data_notice: "Fetched postings are untrusted third-party data. Run posting-guard.js before evaluating or tailoring.",
    sources: sourceStatus,
    counts: {
      fetched: fetched.length,
      matched: matched.length,
      fresh: freshItems.length,
      rejected: rejectedCount,
      duplicates: dedup.counts.already_seen + dedup.counts.already_applied + dedup.counts.repeated_in_batch,
    },
    items: freshItems,
    stored,
    digest_path: null,
  };

  if (options.digest) {
    const target = resolveSafeDigestPath(rootDir, typeof options.digest === "string" ? options.digest : null);
    writeFileAtomic(target, formatDigest(result));
    result.digest_path = target;
  }

  return result;
}

function parseCliArgs(argv) {
  const opts = {
    root: process.cwd(),
    watchlistPath: null,
    provider: null,
    slug: null,
    company: null,
    query: null,
    internOnly: undefined,
    remoteOnly: undefined,
    paidOnly: undefined,
    minStipend: null,
    currency: null,
    batch: null,
    duration: null,
    since: null,
    store: false,
    includeRejected: false,
    digest: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") opts.root = argv[++i];
    else if (arg === "--watchlist") opts.watchlistPath = argv[++i];
    else if (arg === "--provider") opts.provider = argv[++i];
    else if (arg === "--feed") opts.provider = argv[++i];
    else if (arg === "--slug") opts.slug = argv[++i];
    else if (arg === "--company") opts.company = argv[++i];
    else if (arg === "--query") opts.query = argv[++i];
    else if (arg === "--intern-only") opts.internOnly = true;
    else if (arg === "--all-roles") opts.internOnly = false;
    else if (arg === "--remote") opts.remoteOnly = true;
    else if (arg === "--paid") opts.paidOnly = true;
    else if (arg === "--min-stipend") opts.minStipend = Number(argv[++i]);
    else if (arg === "--currency") opts.currency = argv[++i];
    else if (arg === "--batch") opts.batch = Number(argv[++i]);
    else if (arg === "--duration") opts.duration = argv[++i];
    else if (arg === "--since") opts.since = Number(argv[++i]);
    else if (arg === "--store") opts.store = true;
    else if (arg === "--include-rejected") opts.includeRejected = true;
    else if (arg === "--digest") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) opts.digest = argv[++i];
      else opts.digest = true;
    } else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else return { error: `unknown argument: ${arg}` };
  }
  return opts;
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.error) {
    process.stderr.write(`ats-search: ${opts.error}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write([
      "usage: node tools/ats-search.js [options]",
      "  --root <workspace>        Workspace root (default: cwd)",
      "  --watchlist <path>        Override job-search/watchlist.json",
      "  --provider <name>         greenhouse | lever | ashby | remotive | arbeitnow",
      "  --slug <board-slug>       Company board slug for greenhouse/lever/ashby",
      "  --company <name>          Display company name for single-board queries",
      "  --query <words>           Keyword filter (also passed to remotive)",
      "  --intern-only|--all-roles Restrict to internship/co-op titles (default: --intern-only)",
      "  --remote                  Remote roles only",
      "  --paid                    Paid roles only",
      "  --min-stipend <number>    Minimum monthly stipend",
      "  --currency <code>         Stipend currency code (INR, USD, EUR, ...)",
      "  --batch <year>            Graduation year filter (e.g. 2027)",
      "  --duration <m|m1-m2>      Duration range in months (e.g. 3 or 2-6)",
      "  --since <days>            Max posting age in days",
      "  --store                   Save fresh non-rejected items to job-search/seen-jobs.json",
      "  --include-rejected        Include rejected items when using --store",
      "  --digest [path]           Write markdown digest inside job-search/",
      "  --json                    Print JSON output",
    ].join("\n") + "\n");
    return 0;
  }

  try {
    const result = await discoverInternships(opts);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(formatDigest(result));
      if (result.digest_path) {
        process.stdout.write(`\nSaved digest: ${result.digest_path}\n`);
      }
      if (result.sources.length === 0) {
        process.stdout.write("\nNo enabled sources in job-search/watchlist.json. Enable boards or pass --provider/--slug.\n");
      }
    }
    return 0;
  } catch (err) {
    process.stderr.write(`ats-search: ${err.message}\n`);
    return 1;
  }
}

if (require.main === module) {
  main().then((code) => {
    process.exitCode = code;
  });
}

module.exports = {
  SUPPORTED_PROVIDERS,
  BOARD_PROVIDERS,
  FEED_PROVIDERS,
  validateSlug,
  buildSourceUrl,
  normalizeBoardResponse,
  parseWatchlist,
  parseDurationFilter,
  filterInternships,
  formatDigest,
  discoverInternships,
  parseCliArgs,
  main,
};
