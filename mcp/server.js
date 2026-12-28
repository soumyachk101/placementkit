#!/usr/bin/env node
/**
 * [INPUT]: depends on node:path, ../tools/lib/fs-utils, ../tools/{job-key,posting-guard,robots-check,fetch-page,scrape-state,rank-state,salary-lookup,report-data,html-report,search-stats,verify-pdf,verify-layout}; optionally loads ../tools/{portal-manager,email-sync,pipeline-sync,internship-guard,ats-search}
 * [OUTPUT]: exports PROTOCOL_VERSIONS, DEFAULT_PROTOCOL_VERSION, SERVER_INFO, createServer, handleMessage, listTools, callTool, startStdio; runs newline-delimited JSON-RPC 2.0 MCP loop on stdio when executed directly
 * [POS]: zero-dependency Model Context Protocol boundary exposing placementkit local tools to AI coding clients over stdin/stdout with diagnostics on stderr only
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const path = require("node:path");
const { writeFileAtomic, workspacePaths } = require("../tools/lib/fs-utils");
const { makeKey } = require("../tools/job-key");
const { decodePage, expandHome, guard } = require("../tools/posting-guard");
const { gate } = require("../tools/robots-check");
const { DEFAULT_MAX_CHARS, fetchPage, stripTags } = require("../tools/fetch-page");
const {
  countHistory,
  loadSeenState,
  selectCandidates,
  storeJobs,
  trackerPairSet,
} = require("../tools/scrape-state");
const { applyResults, listCandidates, sweepDeadlines } = require("../tools/rank-state");
const {
  collectValidationIssues,
  readRawData,
  searchCompany,
  validateData,
} = require("../tools/salary-lookup");
const { load: loadReportData } = require("../tools/report-data");
const { isSafeHtmlOutputPath, render: renderReport } = require("../tools/html-report");
const { collectStats } = require("../tools/search-stats");
const { verifyPdf } = require("../tools/verify-pdf");
const { analyzeLayout, formatReport: formatLayoutReport, parsePdf } = require("../tools/verify-layout");

const PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"];
const DEFAULT_PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = { name: "placementkit", version: "1.0.1" };
const MAX_FETCH_CHARS = 200_000;
const MAX_LINE_BYTES = 10 * 1024 * 1024;
const GUARD_MODES = new Set(["html", "text", "auto"]);

const ERR_PARSE = -32700;
const ERR_INVALID_REQUEST = -32600;
const ERR_METHOD_NOT_FOUND = -32601;
const ERR_INVALID_PARAMS = -32602;
const ERR_INTERNAL = -32603;

const ROOT_PROP = { type: "string", description: "Workspace root directory." };
const STATE_PROP = { type: "string", description: "Optional override path to seen-jobs.json." };
const TRACKER_PROP = { type: "string", description: "Optional override path to applications.csv." };

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isValidId(id) {
  return id === null || typeof id === "string" || (typeof id === "number" && Number.isFinite(id));
}

function jsonRpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: "2.0", id: isValidId(id) ? id : null, error };
}

function formatToolResult(payload, isError = false) {
  const res = { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
  if (isError) res.isError = true;
  return res;
}

function defTool(name, description, properties, required, handler) {
  const inputSchema = { type: "object", properties, additionalProperties: false };
  if (required && required.length > 0) inputSchema.required = required;
  return { name, description, inputSchema, handler };
}

function requireString(args, field, allowEmpty = false) {
  if (!hasOwn(args, field) || typeof args[field] !== "string") {
    throw new Error(`${field} must be a string`);
  }
  if (!allowEmpty && !args[field].trim()) {
    throw new Error(`${field} must be a non-empty string`);
  }
  return args[field];
}

function optionalString(args, field) {
  if (!hasOwn(args, field) || args[field] === undefined || args[field] === null) return undefined;
  if (typeof args[field] !== "string") throw new Error(`${field} must be a string`);
  return args[field];
}

function optionalInt(args, field, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!hasOwn(args, field) || args[field] === undefined || args[field] === null) return undefined;
  const value = args[field];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function optionalBoolean(args, field) {
  if (!hasOwn(args, field) || args[field] === undefined || args[field] === null) return undefined;
  if (typeof args[field] !== "boolean") throw new Error(`${field} must be a boolean`);
  return args[field];
}

function optionalStringArray(args, field) {
  if (!hasOwn(args, field) || args[field] === undefined || args[field] === null) return undefined;
  if (!Array.isArray(args[field]) || args[field].some((item) => typeof item !== "string")) {
    throw new Error(`${field} must be an array of strings`);
  }
  return args[field];
}

function requireObjectArray(args, field) {
  if (!hasOwn(args, field) || !Array.isArray(args[field])) {
    throw new Error(`${field} must be an array of objects`);
  }
  if (args[field].some((item) => !isPlainObject(item))) {
    throw new Error(`${field} must contain only JSON objects`);
  }
  return args[field];
}

function optionalObjectArray(args, field) {
  if (!hasOwn(args, field) || args[field] === undefined || args[field] === null) return undefined;
  return requireObjectArray(args, field);
}

function resolveWorkspaceFiles(args) {
  const root = optionalString(args, "root") ?? process.cwd();
  const stateArg = optionalString(args, "state");
  const trackerArg = optionalString(args, "tracker");
  const paths = workspacePaths(root);
  return {
    root,
    paths,
    statePath: stateArg ? path.resolve(stateArg) : paths.seenJobs,
    trackerPath: trackerArg ? path.resolve(trackerArg) : paths.trackerCsv,
  };
}

function resolveSalaryPath(args) {
  const dataPath = optionalString(args, "dataPath");
  if (dataPath) return path.resolve(dataPath);
  return workspacePaths(optionalString(args, "root") ?? process.cwd()).salaryData;
}

function tryLoadOptional(fileName) {
  const fullPath = path.join(__dirname, "..", "tools", fileName);
  try {
    return require(fullPath);
  } catch (err) {
    const isMissingSelf =
      err &&
      err.code === "MODULE_NOT_FOUND" &&
      (String(err.message).includes(fullPath) || String(err.message).includes(fileName));
    if (!isMissingSelf) {
      process.stderr.write(`placementkit-mcp: failed to load tools/${fileName}: ${err.message}\n`);
    }
    return null;
  }
}

function buildCoreTools() {
  return [
    defTool(
      "placementkit_job_key",
      "Generate a canonical placementkit job key from company, title, and optional URL.",
      {
        company: { type: "string", description: "Company name." },
        title: { type: "string", description: "Job title." },
        url: { type: "string", description: "Optional posting URL for disambiguation." },
      },
      ["company", "title"],
      (args) => ({
        key: makeKey(
          requireString(args, "company", true),
          requireString(args, "title", true),
          optionalString(args, "url") ?? ""
        ),
      })
    ),
    defTool(
      "placementkit_posting_guard",
      "Sanitize untrusted posting HTML or text and detect hidden blocks, invisible characters, or instruction-like lines.",
      {
        input: { type: "string", description: "Raw HTML or plain text of the posting." },
        mode: { type: "string", enum: ["html", "text", "auto"], description: "Parsing mode (default: auto)." },
      },
      ["input"],
      (args) => {
        const input = requireString(args, "input", true);
        const mode = optionalString(args, "mode") ?? "auto";
        if (!GUARD_MODES.has(mode)) throw new Error("mode must be one of: html, text, auto");
        return guard(input, mode);
      }
    ),
    defTool(
      "placementkit_robots_check",
      "Check RFC 9309 robots.txt rules and SSRF safety before fetching a posting URL.",
      { url: { type: "string", description: "Target HTTP or HTTPS URL." } },
      ["url"],
      async (args) => {
        const res = await gate(requireString(args, "url"));
        return { allowed: res.code === 0, code: res.code, message: res.message };
      }
    ),
    defTool(
      "placementkit_fetch_page",
      "Fetch an HTTP(S) page while enforcing robots.txt and SSRF protections, returning extracted plain text without writing arbitrary files.",
      {
        url: { type: "string", description: "Target HTTP or HTTPS URL." },
        maxChars: {
          type: "integer",
          minimum: 1,
          maximum: MAX_FETCH_CHARS,
          description: `Maximum extracted characters to return (default: ${DEFAULT_MAX_CHARS}).`,
        },
      },
      ["url"],
      async (args) => {
        const url = requireString(args, "url");
        let parsed;
        try {
          parsed = new URL(url);
        } catch {
          throw new Error("url must be a valid HTTP or HTTPS URL");
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          throw new Error("url must use http or https scheme");
        }
        const maxChars = optionalInt(args, "maxChars", 1, MAX_FETCH_CHARS) ?? DEFAULT_MAX_CHARS;
        const result = await fetchPage(url);
        if (result.refused) return { refused: true, url, logs: result.logs, message: result.message };
        const extracted = stripTags(decodePage(result.body), maxChars + 1);
        const truncated = extracted.length > maxChars;
        return {
          refused: false,
          status: result.status,
          finalUrl: result.finalUrl,
          bytes: result.body.length,
          truncated,
          logs: result.logs,
          text: truncated ? extracted.slice(0, maxChars) : extracted,
        };
      }
    ),
    defTool(
      "placementkit_scrape_candidates",
      "Deduplicate scraped jobs against job-search/seen-jobs.json and applications.csv without mutating state.",
      {
        jobs: { type: "array", items: { type: "object" }, description: "Array of scraped job objects." },
        root: ROOT_PROP,
        state: STATE_PROP,
        tracker: TRACKER_PROP,
      },
      ["jobs"],
      (args) => {
        const jobs = requireObjectArray(args, "jobs");
        const { statePath, trackerPath } = resolveWorkspaceFiles(args);
        const { seen } = loadSeenState(statePath);
        const { selected, counts } = selectCandidates(jobs, seen, trackerPairSet(trackerPath), false);
        return { selected, ...counts };
      }
    ),
    defTool(
      "placementkit_scrape_store",
      "Validate and store new scraped jobs into job-search/seen-jobs.json.",
      {
        jobs: { type: "array", items: { type: "object" }, description: "Array of complete job objects to store." },
        root: ROOT_PROP,
        state: STATE_PROP,
        tracker: TRACKER_PROP,
      },
      ["jobs"],
      (args) => {
        const jobs = requireObjectArray(args, "jobs");
        const { statePath, trackerPath } = resolveWorkspaceFiles(args);
        return storeJobs(statePath, trackerPath, jobs);
      }
    ),
    defTool(
      "placementkit_scrape_history",
      "Count prior entries in job-search/seen-jobs.json for a given portal name and domain.",
      {
        portal: { type: "string", description: "Portal identifier." },
        domain: { type: "string", description: "Portal domain for legacy URL fallback matching." },
        root: ROOT_PROP,
        state: STATE_PROP,
      },
      ["portal", "domain"],
      (args) => {
        const { statePath } = resolveWorkspaceFiles(args);
        const { seen } = loadSeenState(statePath);
        return countHistory(seen, requireString(args, "portal"), requireString(args, "domain"));
      }
    ),
    defTool(
      "placementkit_rank_candidates",
      "List unranked or retry-eligible postings from job-search/seen-jobs.json excluding applied roles.",
      {
        root: ROOT_PROP,
        state: STATE_PROP,
        tracker: TRACKER_PROP,
        all: { type: "boolean", description: "Include ranked/expired entries except skipped." },
        focus: { type: "string", description: "Optional substring filter across title, company, strengths, and gaps." },
        limit: { type: "integer", minimum: 0, description: "Maximum number of candidates to return (0 for unlimited)." },
      },
      null,
      (args) => {
        const { statePath, trackerPath } = resolveWorkspaceFiles(args);
        const opts = { all: optionalBoolean(args, "all") ?? false, focus: optionalString(args, "focus") ?? null };
        const limit = optionalInt(args, "limit", 0);
        if (limit !== undefined) opts.limit = limit;
        return listCandidates(statePath, trackerPath, opts);
      }
    ),
    defTool(
      "placementkit_rank_sweep",
      "Check ranked postings for passed or urgent deadlines and optionally mark expired entries.",
      {
        root: ROOT_PROP,
        state: STATE_PROP,
        today: { type: "string", description: "Optional ISO date override (YYYY-MM-DD)." },
        write: { type: "boolean", description: "Persist expired status updates to seen-jobs.json." },
        exclude: { type: "string", description: "Comma-separated job keys to exclude from expiry." },
      },
      null,
      (args) => {
        const { statePath } = resolveWorkspaceFiles(args);
        const opts = { write: optionalBoolean(args, "write") ?? false, exclude: optionalString(args, "exclude") ?? "" };
        const today = optionalString(args, "today");
        if (today !== undefined) opts.today = today;
        return sweepDeadlines(statePath, opts);
      }
    ),
    defTool(
      "placementkit_rank_apply",
      "Apply structured fit-ranking results to job-search/seen-jobs.json with optional dry run.",
      {
        results: { type: "array", items: { type: "object" }, description: "Array of scoring result objects." },
        root: ROOT_PROP,
        state: STATE_PROP,
        tracker: TRACKER_PROP,
        today: { type: "string", description: "Optional ISO date override (YYYY-MM-DD)." },
        dryRun: { type: "boolean", description: "Compute rankings without writing seen-jobs.json." },
      },
      ["results"],
      (args) => {
        const results = requireObjectArray(args, "results");
        const { statePath, trackerPath } = resolveWorkspaceFiles(args);
        const opts = { dryRun: optionalBoolean(args, "dryRun") ?? false };
        const today = optionalString(args, "today");
        if (today !== undefined) opts.today = today;
        const { warning, output } = applyResults(statePath, trackerPath, results, opts);
        return warning ? { warning, ...output } : output;
      }
    ),
    defTool(
      "placementkit_salary_lookup",
      "Look up fuzzy-matched company compensation benchmarks from job-search/salary-data.json.",
      {
        company: { type: "string", description: "Company name to search." },
        city: { type: "string", description: "Optional city filter." },
        root: ROOT_PROP,
        dataPath: { type: "string", description: "Optional explicit path to salary-data.json." },
      },
      ["company"],
      (args) => {
        const company = requireString(args, "company");
        const city = optionalString(args, "city") ?? null;
        const data = validateData(readRawData(resolveSalaryPath(args)));
        return { company, city, matches: searchCompany(data, company, city), metadata: data.metadata ?? null };
      }
    ),
    defTool(
      "placementkit_salary_validate",
      "Validate the schema and numeric fields of job-search/salary-data.json.",
      {
        root: ROOT_PROP,
        dataPath: { type: "string", description: "Optional explicit path to salary-data.json." },
      },
      null,
      (args) => {
        const target = resolveSalaryPath(args);
        const { errors, warnings } = collectValidationIssues(readRawData(target));
        return { ok: errors.length === 0, errors, warnings, dataPath: target };
      }
    ),
    defTool(
      "placementkit_report_generate",
      "Generate the self-contained HTML application dashboard; output path must end in .html and cannot resolve via symlink to another extension.",
      {
        root: ROOT_PROP,
        out: { type: "string", description: "Optional output .html path (default: <root>/job-search/reports/application-dashboard.html)." },
      },
      null,
      (args) => {
        const root = optionalString(args, "root") ?? process.cwd();
        const outArg = optionalString(args, "out");
        const outPath = outArg
          ? expandHome(outArg)
          : path.join(workspacePaths(root).reportsDir, "application-dashboard.html");
        if (!isSafeHtmlOutputPath(outPath)) {
          throw new Error("out must end in .html (and not be a symlink resolving to another file type)");
        }
        const data = loadReportData(root);
        const html = renderReport(data);
        writeFileAtomic(outPath, html);
        return {
          outPath,
          bytes: Buffer.byteLength(html, "utf8"),
          sent: data.sent.length,
          counts: data.counts,
          progressRate: data.progressRate,
          rejectionRate: data.rejectionRate,
          unknownStatuses: [...data.unknown].sort(),
        };
      }
    ),
    defTool(
      "placementkit_search_stats",
      "Return privacy-safe aggregate job-search counts without company names, roles, URLs, or file paths.",
      { root: ROOT_PROP },
      null,
      (args) => collectStats(optionalString(args, "root") ?? process.cwd())
    ),
    defTool(
      "placementkit_verify_pdf",
      "Verify PDF page count, extracted text length, required snippets, and ASCII hyphen date ranges using Poppler.",
      {
        pdf: { type: "string", description: "Path to the PDF file." },
        pages: { type: "integer", minimum: 1, description: "Expected exact page count." },
        minChars: { type: "integer", minimum: 0, description: "Minimum non-whitespace characters (default: 1)." },
        contains: { type: "array", items: { type: "string" }, description: "Required text snippets." },
        asciiDates: { type: "boolean", description: "Reject non-ASCII dashes in date ranges." },
        root: ROOT_PROP,
      },
      ["pdf"],
      (args) => {
        const pdf = requireString(args, "pdf");
        const res = verifyPdf(pdf, {
          expectedPages: optionalInt(args, "pages", 1) ?? null,
          minChars: optionalInt(args, "minChars", 0) ?? 1,
          requiredText: optionalStringArray(args, "contains") ?? [],
          asciiDates: optionalBoolean(args, "asciiDates") ?? false,
          rootDir: optionalString(args, "root") ?? process.cwd(),
        });
        return { ok: true, pdf, pages: res.pages, extractor: res.extractor, chars: res.text.length };
      }
    ),
    defTool(
      "placementkit_verify_layout",
      "Inspect a PDF for whitespace gaps, orphan headings, sparse trailing pages, and crowded footers via pdftotext -bbox.",
      { pdf: { type: "string", description: "Path to the PDF file." } },
      ["pdf"],
      (args) => {
        const pdf = requireString(args, "pdf");
        const analysis = analyzeLayout(parsePdf(pdf));
        return {
          ok: analysis.problems.length === 0,
          pdf,
          pageCount: analysis.pageCount,
          problems: analysis.problems,
          pages: analysis.pages,
          report: formatLayoutReport(pdf, analysis),
        };
      }
    ),
  ];
}

function buildOptionalTools() {
  const tools = [];

  const portalManager = tryLoadOptional("portal-manager.js");
  if (portalManager && typeof portalManager.listPortals === "function") {
    tools.push(
      defTool(
        "placementkit_portal_list",
        "Discover local portal plugins configured under job-search/portals/.",
        { root: ROOT_PROP },
        null,
        (args) => portalManager.listPortals(optionalString(args, "root") ?? process.cwd())
      )
    );
  }
  if (portalManager && typeof portalManager.auditPortal === "function") {
    tools.push(
      defTool(
        "placementkit_portal_audit",
        "Audit a portal plugin directory for unsafe lifecycle scripts or disallowed config files.",
        { dir: { type: "string", description: "Path to the portal plugin directory." } },
        ["dir"],
        (args) => portalManager.auditPortal(requireString(args, "dir"))
      )
    );
  }

  const emailSync = tryLoadOptional("email-sync.js");
  if (emailSync && typeof emailSync.getStatus === "function") {
    tools.push(
      defTool(
        "placementkit_email_status",
        "Return email-sync state metadata without modifying the tracker.",
        { root: ROOT_PROP },
        null,
        (args) => emailSync.getStatus(optionalString(args, "root") ?? process.cwd())
      )
    );
  }
  if (emailSync && typeof emailSync.proposeUpdates === "function") {
    tools.push(
      defTool(
        "placementkit_email_propose",
        "Classify email message objects into read-only tracker update proposals for user review.",
        {
          root: ROOT_PROP,
          messages: {
            type: "array",
            items: { type: "object" },
            description: "Array of message objects ({ id, from, subject, body, date }).",
          },
        },
        ["messages"],
        (args) =>
          emailSync.proposeUpdates(
            optionalString(args, "root") ?? process.cwd(),
            requireObjectArray(args, "messages")
          )
      )
    );
  }

  const pipelineSync = tryLoadOptional("pipeline-sync.js");
  if (pipelineSync && typeof pipelineSync.planSync === "function") {
    tools.push(
      defTool(
        "placementkit_pipeline_plan",
        "Compute an idempotent, filenames-only pipeline sync plan from seen-jobs.json and applications.csv.",
        {
          root: ROOT_PROP,
          minScore: { type: "number", description: "Minimum fit score threshold for ranked postings." },
          all: { type: "boolean", description: "Include all ranked postings regardless of score threshold." },
          remote: {
            type: "array",
            items: { type: "object" },
            description: "Optional snapshot of remote records ({ page_id, key, url, status }).",
          },
          rebuild: { type: "boolean", description: "Treat remote state as empty when planning a rebuild." },
        },
        null,
        (args) => {
          const opts = {};
          if (hasOwn(args, "minScore") && args.minScore !== undefined && args.minScore !== null) {
            if (typeof args.minScore !== "number" || !Number.isFinite(args.minScore)) {
              throw new Error("minScore must be a finite number");
            }
            opts.minScore = args.minScore;
          }
          const all = optionalBoolean(args, "all");
          if (all !== undefined) opts.all = all;
          const remote = optionalObjectArray(args, "remote");
          if (remote !== undefined) opts.remote = remote;
          const rebuild = optionalBoolean(args, "rebuild");
          if (rebuild !== undefined) opts.rebuild = rebuild;
          return pipelineSync.planSync(optionalString(args, "root") ?? process.cwd(), opts);
        }
      )
    );
  }

  const internshipGuard = tryLoadOptional("internship-guard.js");
  if (internshipGuard && typeof internshipGuard.evaluateInternship === "function") {
    tools.push(defTool(
      "placementkit_internship_guard",
      "Parse internship fields, flag student scam/fee red flags, and check profile conflicts.",
      {
        posting: { type: "object", description: "Posting fields ({ title, location, description, text, contact_email, employment_type })." },
        profilePrefs: { type: "object", description: "Optional preference overrides ({ graduationYear, examWindows, minStipend, currency })." },
      },
      ["posting"],
      (args) => {
        if (!isPlainObject(args.posting)) throw new Error("posting must be an object");
        if (args.profilePrefs !== undefined && !isPlainObject(args.profilePrefs)) {
          throw new Error("profilePrefs must be an object");
        }
        return internshipGuard.evaluateInternship(args.posting, args.profilePrefs ?? {});
      }
    ));
  }
  const atsSearch = tryLoadOptional("ats-search.js");
  if (atsSearch && typeof atsSearch.discoverInternships === "function") {
    tools.push(defTool(
      "placementkit_internship_discover",
      "Discover internships from public Greenhouse/Lever/Ashby boards or Remotive/Arbeitnow feeds with scam checks and dedup.",
      {
        root: ROOT_PROP,
        provider: { type: "string", description: "greenhouse | lever | ashby | remotive | arbeitnow" },
        slug: { type: "string", description: "Company board slug for ATS providers." },
        company: { type: "string", description: "Display company name." },
        query: { type: "string", description: "Keyword filter." },
        remoteOnly: { type: "boolean", description: "Filter to remote roles only." },
        paidOnly: { type: "boolean", description: "Filter to paid roles only." },
        batch: { type: "number", description: "Graduation year filter (e.g. 2027)." },
        minStipend: { type: "number", description: "Minimum monthly stipend filter." },
        currency: { type: "string", description: "Currency code (INR, USD, EUR, ...)." },
        since: { type: "number", description: "Max posting age in days." },
        store: { type: "boolean", description: "Persist clean new roles into seen-jobs.json." },
        digest: { type: "boolean", description: "Write job-search/reports/internship-digest.md." },
      },
      null,
      (args) => atsSearch.discoverInternships({
        root: optionalString(args, "root") ?? process.cwd(),
        provider: optionalString(args, "provider"),
        slug: optionalString(args, "slug"),
        company: optionalString(args, "company"),
        query: optionalString(args, "query"),
        remoteOnly: optionalBoolean(args, "remoteOnly"),
        paidOnly: optionalBoolean(args, "paidOnly"),
        batch: typeof args.batch === "number" && Number.isInteger(args.batch) ? args.batch : undefined,
        minStipend: typeof args.minStipend === "number" && Number.isFinite(args.minStipend) ? args.minStipend : undefined,
        currency: optionalString(args, "currency"),
        since: typeof args.since === "number" && Number.isFinite(args.since) ? args.since : undefined,
        store: optionalBoolean(args, "store"),
        digest: optionalBoolean(args, "digest"),
      })
    ));
  }

  return tools;
}

function buildToolRegistry() {
  return [...buildCoreTools(), ...buildOptionalTools()];
}

function listTools() {
  return buildToolRegistry().map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));
}

async function callTool(name, rawArgs = {}) {
  if (typeof name !== "string" || !name.trim()) {
    return formatToolResult({ error: "Tool name must be a non-empty string" }, true);
  }
  const args = rawArgs === undefined ? {} : rawArgs;
  if (!isPlainObject(args)) {
    return formatToolResult({ error: "Tool arguments must be an object" }, true);
  }
  const tool = buildToolRegistry().find((entry) => entry.name === name);
  if (!tool) {
    return formatToolResult({ error: `Unknown tool: ${name}` }, true);
  }
  try {
    return formatToolResult(await tool.handler(args), false);
  } catch (err) {
    const payload = { error: err instanceof Error ? err.message : String(err) };
    if (err instanceof Error && err.name && err.name !== "Error") payload.code = err.name;
    return formatToolResult(payload, true);
  }
}

function negotiateProtocolVersion(params) {
  const requested = params && typeof params.protocolVersion === "string" ? params.protocolVersion : null;
  return requested && PROTOCOL_VERSIONS.includes(requested) ? requested : DEFAULT_PROTOCOL_VERSION;
}

async function handleMessage(raw, errStream = process.stderr) {
  let msg = raw;
  if (typeof raw === "string") {
    try {
      msg = JSON.parse(raw);
    } catch {
      return jsonRpcError(null, ERR_PARSE, "Parse error");
    }
  }

  if (!isPlainObject(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    const rawId = isPlainObject(msg) && hasOwn(msg, "id") ? msg.id : null;
    return jsonRpcError(rawId, ERR_INVALID_REQUEST, "Invalid Request");
  }

  const hasId = hasOwn(msg, "id") && msg.id !== undefined;
  if (hasId && !isValidId(msg.id)) {
    return jsonRpcError(null, ERR_INVALID_REQUEST, "Invalid Request: id must be string, number, or null");
  }
  // Notifications carry no id and must never produce a stdout response.
  if (!hasId) return null;

  const { id, method, params } = msg;
  try {
    if (method === "initialize") {
      if (params !== undefined && !isPlainObject(params)) {
        return jsonRpcError(id, ERR_INVALID_PARAMS, "Invalid params: initialize expects an object");
      }
      return jsonRpcResult(id, {
        protocolVersion: negotiateProtocolVersion(params),
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
    }
    if (method === "ping") return jsonRpcResult(id, {});
    if (method === "tools/list") {
      if (params !== undefined && !isPlainObject(params)) {
        return jsonRpcError(id, ERR_INVALID_PARAMS, "Invalid params: tools/list expects an object");
      }
      return jsonRpcResult(id, { tools: listTools() });
    }
    if (method === "tools/call") {
      if (!isPlainObject(params)) {
        return jsonRpcError(id, ERR_INVALID_PARAMS, "Invalid params: tools/call expects an object");
      }
      if (typeof params.name !== "string" || !params.name.trim()) {
        return jsonRpcError(id, ERR_INVALID_PARAMS, "Invalid params: tools/call requires a non-empty name string");
      }
      if (params.arguments !== undefined && !isPlainObject(params.arguments)) {
        return jsonRpcError(id, ERR_INVALID_PARAMS, "Invalid params: arguments must be an object");
      }
      return jsonRpcResult(id, await callTool(params.name, params.arguments ?? {}));
    }
    return jsonRpcError(id, ERR_METHOD_NOT_FOUND, `Method not found: ${method}`);
  } catch (err) {
    errStream.write(`placementkit-mcp: internal error handling ${method}: ${err instanceof Error ? err.message : String(err)}\n`);
    return jsonRpcError(id, ERR_INTERNAL, "Internal error");
  }
}

function createServer(options = {}) {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const errStream = options.err ?? process.stderr;

  let started = false;
  let stopped = false;
  let buffer = "";
  let droppingOversized = false;
  let queue = Promise.resolve();
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  function enqueueLine(rawLine) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line.trim()) return;
    queue = queue
      .then(async () => {
        const response = await handleMessage(line, errStream);
        if (response !== null && response !== undefined) output.write(`${JSON.stringify(response)}\n`);
      })
      .catch((err) => {
        errStream.write(`placementkit-mcp: unhandled transport error: ${err instanceof Error ? err.message : String(err)}\n`);
      });
  }

  function onData(chunk) {
    buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    while (true) {
      const nl = buffer.indexOf("\n");
      if (nl === -1) break;
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (droppingOversized) {
        droppingOversized = false;
        enqueueLine(JSON.stringify(jsonRpcError(null, ERR_INVALID_REQUEST, "Message exceeds size limit")));
        continue;
      }
      enqueueLine(line);
    }
    if (Buffer.byteLength(buffer, "utf8") > MAX_LINE_BYTES) {
      buffer = "";
      droppingOversized = true;
    }
  }

  function onEnd() {
    if (droppingOversized) {
      droppingOversized = false;
      enqueueLine(JSON.stringify(jsonRpcError(null, ERR_INVALID_REQUEST, "Message exceeds size limit")));
    } else if (buffer.trim()) {
      const tail = buffer;
      buffer = "";
      enqueueLine(tail);
    }
    queue.then(() => resolveDone());
  }

  function onError(err) {
    errStream.write(`placementkit-mcp: stdin error: ${err instanceof Error ? err.message : String(err)}\n`);
    resolveDone();
  }

  function start() {
    if (started || stopped) return api;
    started = true;
    if (typeof input.setEncoding === "function") input.setEncoding("utf8");
    input.on("data", onData);
    input.on("end", onEnd);
    input.on("error", onError);
    if (typeof input.resume === "function") input.resume();
    return api;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    input.removeListener("data", onData);
    input.removeListener("end", onEnd);
    input.removeListener("error", onError);
    queue.then(() => resolveDone());
  }

  const api = { start, stop, done, handleMessage, listTools, callTool };
  return api;
}

function startStdio(options = {}) {
  return createServer(options).start();
}

if (require.main === module) {
  startStdio();
}

module.exports = {
  PROTOCOL_VERSIONS,
  DEFAULT_PROTOCOL_VERSION,
  SERVER_INFO,
  createServer,
  handleMessage,
  listTools,
  callTool,
  startStdio,
};
