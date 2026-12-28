#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:path, ./lib/fs-utils, ./rank-state (companyKey)
 * [OUTPUT]: exports getStatus, classifyMessage, proposeUpdates, applyApproved, normalizeCompany; CLI for status, propose, and apply
 * [POS]: provider-neutral email status sync planner and guarded applier for job-search/applications.csv and outcome.md archives
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  daysBetweenIso, folderName, parseCsvRows, parseIsoDate, readCsvObjects,
  readJsonFile, sanitizeTrackerNote, todayIso, workspacePaths, writeFileAtomic, writeJsonAtomic,
} = require("./lib/fs-utils");
const { companyKey } = require("./rank-state");

const STATE_FILENAME = "email-sync-state.json";
const STALE_DAYS = 30;
const OPENING_MAX_LINES = 8;
const OPENING_MAX_CHARS = 800;

const FINAL_STATUSES = new Set("hired rejected no_response offer_declined withdrawn".split(" "));

const GENERIC_DOMAINS = new Set(
  "gmail googlemail outlook hotmail live msn yahoo icloud me proton protonmail fastmail zoho aol mail " +
    "greenhouse greenhouse-mail lever myworkday workday ashbyhq ashby smartrecruiters icims bamboohr workable workablemail " +
    "linkedin indeed glassdoor wellfound unstop internshala naukri jobvite successfactors taleo rippling recruitee teamtailor jazzhr breezy"
  .split(" ")
);

const DOMAIN_STOP_LABELS = new Set(
  "com org net io ai co app dev tech jobs careers career recruiting recruit talent hr hiring people mail email " +
    "noreply no-reply notification notifications updates info team mg em us eu uk in de fr dk se no nl ca au sg jp global hq www"
  .split(" ")
);

const SIGNAL_RULES = [
  {
    signal: "rejection",
    proposed_status: "rejected",
    patterns: [
      /\b(?:moving|move|proceeding|going)\s+forward\s+with\s+(?:other|another)\s+candidates?\b/i,
      /\bpursue\s+(?:other|another)\s+candidates?\b/i,
      /\bselected\s+(?:other|another)\s+candidates?\b/i,
      /\b(?:were|was|are)\s+not\s+selected\b/i,
      /\bnot\s+been\s+selected\b/i,
      /\bunable\s+to\s+(?:proceed|offer|move\s+forward|continue)\b/i,
      /\b(?:will|can|would)\s+not\s+be\s+(?:moving|going|proceeding)\s+forward\b/i,
      /\bwon['’]t\s+be\s+(?:moving|going|proceeding)\s+forward\b/i,
      /\bnot\s+(?:moving|going|proceeding)\s+forward\s+with\s+your\s+application\b/i,
      /\bnot\s+able\s+to\s+(?:move\s+forward|proceed|offer)\b/i,
      /\bdecided\s+not\s+to\s+(?:continue|proceed|move\s+forward)\b/i,
      /\bnot\s+advancing\s+your\s+application\b/i,
      /\b(?:position|role)\s+has\s+been\s+filled\b/i,
      /\bregret\s+to\s+inform\s+you\b/i,
      /\bcannot\s+offer\s+you\b/i,
    ],
  },
  {
    signal: "offer",
    proposed_status: "offer",
    patterns: [
      /\b(?:pleased|delighted|excited|happy|thrilled)\s+to\s+offer\b/i,
      /\bextend(?:ing)?\s+(?:you\s+)?an?\s+(?:formal\s+|written\s+|job\s+|internship\s+)?offer\b/i,
      /\bformal\s+offer\b/i,
      /\boffer\s+letter\b/i,
      /\bwritten\s+offer\b/i,
      /\boffer\s+of\s+(?:employment|internship)\b/i,
      /\b(?:job|internship)\s+offer\b/i,
    ],
  },
  {
    signal: "assessment",
    proposed_status: "interview",
    patterns: [
      /\bonline\s+assessment\b/i,
      /\bcoding\s+(?:challenge|assessment|test)\b/i,
      /\btechnical\s+assessment\b/i,
      /\bskills?\s+assessment\b/i,
      /\btake[-\s]?home\s+(?:assignment|challenge|project|task|exercise)\b/i,
      /\bcomplete\s+your\s+(?:online\s+)?assessment\b/i,
      /\b(?:hackerrank|codility|codesignal|karat)\b/i,
    ],
  },
  {
    signal: "interview",
    proposed_status: "interview",
    patterns: [
      /\bschedule\s+(?:a|an)\s+(?:\w+\s+)?(?:call|chat|interview|screen|conversation)\b/i,
      /\binvit(?:e|ed|ing)\s+you\s+to\s+(?:an?\s+)?(?:interview|phone\s+screen|next\s+round|technical\s+round|final\s+round|panel)\b/i,
      /\binterview\s+invitation\b/i,
      /\bphone\s+screen\b/i,
      /\brecruiter\s+screen\b/i,
      /\btechnical\s+interview\b/i,
      /\bbehavioral\s+interview\b/i,
      /\bhiring\s+manager\s+(?:interview|screen|chat|call)\b/i,
      /\bnext\s+round\b/i,
      /\bon[-\s]?site\s+interview\b/i,
      /\bfinal\s+round\b/i,
      /\bpanel\s+interview\b/i,
      /\bvideo\s+interview\b/i,
    ],
  },
  {
    signal: "ack",
    proposed_status: "applied",
    patterns: [
      /\b(?:we(?:'ve|\s+have)?\s+)?received\s+your\s+application\b/i,
      /\bapplication\s+(?:has\s+been\s+)?received\b/i,
      /\bthanks?\s+(?:you\s+)?for\s+applying\b/i,
      /\bconfirming\s+receipt\s+of\s+your\s+application\b/i,
      /\bsuccessfully\s+submitted\s+your\s+application\b/i,
      /\breceived\s+your\s+(?:resume|cv)\b/i,
    ],
  },
];

const SUSPICIOUS_RE = [
  /\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?\b/i,
  /\bsystem\s+prompt\b/i,
  /\bexecute\s+(?:this|the\s+following)\s+command\b/i,
  /\bmark\s+this\s+application\s+as\s+hired\b/i,
];

const STAGE_RULES = [
  ["Offer received", /\boffer\b/i],
  ["Final round", /\bfinal\s+round\b/i],
  ["Case interview", /\bcase\s+(?:interview|study)|presentation\b/i],
  ["Technical interview", /\btechnical\s+(?:interview|round)|system\s+design\b/i],
  ["Phone screen", /\bphone\s+screen|recruiter\s+screen|schedule\s+(?:a|an)\s+(?:\w+\s+)?call|intro\s+call\b/i],
];

const QUOTE_BOUNDARY_RE = /^(?:on\s+.+wrote:|----+original message----+|--+\s*forwarded message\s*--+|from:\s+.+@)/i;
const DATE_FIND_RE = /\b(\d{4}-\d{2}-\d{2})\b/g;
const UTF8_FATAL = new TextDecoder("utf-8", { fatal: true });

const LEGAL_WORDS = new Set(
  "ab ag aps as asa bv co corp corporation gmbh group holding holdings inc incorporated kg limited llc llp ltd nv oy oyj plc pte pty pvt sa sarl sas se spa srl the".split(" ")
);

function stateFilePath(rootDir) { return path.join(workspacePaths(rootDir).jobSearch, STATE_FILENAME); }
function defaultState() { return { last_sync: null, processed_message_ids: [] }; }

function loadState(rootDir) {
  const filePath = stateFilePath(rootDir);
  if (!fs.existsSync(filePath)) return { exists: false, path: filePath, state: defaultState() };
  const raw = readJsonFile(filePath);
  const ids = Array.isArray(raw?.processed_message_ids)
    ? [...new Set(raw.processed_message_ids.filter((id) => typeof id === "string" && id.trim()))]
    : [];
  return { exists: true, path: filePath, state: { last_sync: parseIsoDate(raw?.last_sync) ?? null, processed_message_ids: ids } };
}

function normalizeStatus(raw) { return String(raw ?? "").trim().toLowerCase().replace(/\s+/g, "_"); }
function isFinalStatus(raw) { return FINAL_STATUSES.has(normalizeStatus(raw)); }

function normalizeCompany(name) {
  // Replace commas and parentheses with spaces so "Acme,Inc." feeds companyKey cleanly while preserving "A/S".
  return companyKey(String(name ?? "").replace(/[,()]+/g, " ").trim());
}

function companyTokens(name) {
  const prepared = String(name ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!prepared) return [];
  const tokens = prepared.split(/\s+/).filter(Boolean);
  while (tokens.length > 1 && LEGAL_WORDS.has(tokens[tokens.length - 1])) tokens.pop();
  if (tokens.length > 1 && tokens[0] === "the") tokens.shift();
  return tokens;
}

function normalizeEmailDate(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const isoPrefix = parseIsoDate(trimmed.slice(0, 10));
  if (isoPrefix) return isoPrefix;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : null;
}

function extractOpeningText(body) {
  const kept = [];
  let charCount = 0;
  for (const rawLine of String(body ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (QUOTE_BOUNDARY_RE.test(line)) break;
    if (line.startsWith(">")) continue;
    if (kept.length >= OPENING_MAX_LINES || charCount >= OPENING_MAX_CHARS) break;
    kept.push(line);
    charCount += line.length + 1;
  }
  return kept.join("\n").slice(0, OPENING_MAX_CHARS);
}

function extractSenderParts(from) {
  const raw = String(from ?? "").trim();
  const angleMatch = /^(.*?)<([^>]+)>/.exec(raw);
  const displayName = (angleMatch ? angleMatch[1] : raw.includes("@") ? "" : raw).replace(/^["'\s]+|["'\s]+$/g, "").trim();
  const address = (angleMatch ? angleMatch[2] : raw.includes("@") ? raw : "").trim().toLowerCase();
  const atIdx = address.lastIndexOf("@");
  const domain = atIdx >= 0 ? address.slice(atIdx + 1).replace(/[>\s]+$/g, "") : "";
  const domainLabels = domain.split(".").map((p) => p.replace(/[^a-z0-9-]/g, "").toLowerCase()).filter(Boolean);
  const brandLabels = domainLabels.some((lbl) => GENERIC_DOMAINS.has(lbl))
    ? []
    : domainLabels.filter((lbl) => lbl.length >= 3 && !DOMAIN_STOP_LABELS.has(lbl));
  return { displayName, address, domain, brandLabels };
}

function containsPhrase(haystackText, tokens) {
  if (!tokens.length) return false;
  const hay = ` ${String(haystackText ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  return hay.includes(` ${tokens.join(" ")} `);
}

function detectStageHint(signal, subject, opening) {
  if (signal === "offer") return "Offer received";
  if (signal !== "interview") return null;
  const text = `${subject}\n${opening}`;
  for (const [label, re] of STAGE_RULES) {
    if (label !== "Offer received" && re.test(text)) return label;
  }
  return null;
}

function isSuspiciousContent(subject, opening) {
  const text = `${subject}\n${opening}`;
  return SUSPICIOUS_RE.some((re) => re.test(text));
}

function classifyMessage(message) {
  if (!message || typeof message !== "object") return null;
  const subject = String(message.subject ?? "").trim();
  const opening = extractOpeningText(message.body);
  if (!subject && !opening) return null;

  for (const rule of SIGNAL_RULES) {
    for (const re of rule.patterns) {
      const subHit = re.exec(subject);
      const hit = subHit || re.exec(opening);
      if (hit) {
        return {
          signal: rule.signal, proposed_status: rule.proposed_status, matched_phrase: hit[0],
          location: subHit ? "subject" : "opening", stage_hint: detectStageHint(rule.signal, subject, opening),
          needs_decision: rule.signal === "offer", suspicious: isSuspiciousContent(subject, opening),
        };
      }
    }
  }
  return null;
}

function matchApplications(message, apps) {
  const sender = extractSenderParts(message.from);
  const subject = String(message.subject ?? "");
  const opening = extractOpeningText(message.body);
  const displayKey = normalizeCompany(sender.displayName);

  const scored = [];
  for (const app of apps) {
    const key = normalizeCompany(app.company);
    const tokens = companyTokens(app.company);
    if (!key) continue;
    const minTokenOk = tokens.length > 0 && (tokens.length > 1 || tokens[0].length >= 3);
    let matchedOn = null;
    if (sender.brandLabels.some((lbl) => normalizeCompany(lbl) === key)) matchedOn = "sender_domain";
    else if (displayKey && displayKey === key) matchedOn = "sender_display";
    else if (tokens.length > 0 && containsPhrase(sender.displayName, tokens)) matchedOn = "sender_display";
    else if (minTokenOk && containsPhrase(subject, tokens)) matchedOn = "subject";
    else if (minTokenOk && containsPhrase(opening, tokens)) matchedOn = "opening";
    if (matchedOn) scored.push({ app, key, matchedOn });
  }

  if (scored.length === 0) return { status: "none", matches: [] };
  if (new Set(scored.map((m) => m.key)).size > 1) return { status: "ambiguous", matches: scored.map((m) => m.app) };
  if (scored.length === 1) return { status: "matched", app: scored[0].app, matchedOn: scored[0].matchedOn };

  // Multiple roles at the same company: narrow only if one role title matches uniquely.
  const roleHits = scored.filter(({ app }) => {
    const rTokens = String(app.role ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter((t) => t.length >= 2);
    return rTokens.length > 0 && containsPhrase(`${subject} ${opening}`, rTokens);
  });
  return roleHits.length === 1
    ? { status: "matched", app: roleHits[0].app, matchedOn: `${roleHits[0].matchedOn}+role` }
    : { status: "ambiguous", matches: scored.map((m) => m.app) };
}

function outcomePathFor(paths, company, role) {
  return path.join(paths.applicationsDir, folderName(company, role), "outcome.md");
}

function latestDateFromText(text) {
  let latest = null;
  DATE_FIND_RE.lastIndex = 0;
  let match;
  while ((match = DATE_FIND_RE.exec(String(text ?? ""))) !== null) {
    const valid = parseIsoDate(match[1]);
    if (valid && (!latest || valid > latest)) latest = valid;
  }
  return latest;
}

function lastActivityDate(app, outcomePath) {
  let latest = parseIsoDate(app.date);
  const noteDate = latestDateFromText(app.notes);
  if (noteDate && (!latest || noteDate > latest)) latest = noteDate;
  if (fs.existsSync(outcomePath)) {
    const docDate = latestDateFromText(fs.readFileSync(outcomePath, "utf8"));
    if (docDate && (!latest || docDate > latest)) latest = docDate;
  }
  return latest;
}

function readTrackerIndexed(trackerPath) {
  const { header, rows } = readCsvObjects(trackerPath);
  return { header, rows: rows.map((row, index) => ({ row_index: index, ...row, _norm_status: normalizeStatus(row.status) })) };
}

function getStatus(rootDir = process.cwd()) {
  const paths = workspacePaths(rootDir);
  const { exists: stateExists, path: statePath, state } = loadState(rootDir);
  const base = { state_exists: stateExists, state_path: statePath, last_sync: state.last_sync, processed_count: state.processed_message_ids.length };
  if (!fs.existsSync(paths.trackerCsv)) {
    return { tracker_exists: false, ...base, open_count: 0, drafted_count: 0, final_count: 0, open_applications: [] };
  }
  const { rows } = readTrackerIndexed(paths.trackerCsv);
  const openApps = rows.filter((r) => !isFinalStatus(r._norm_status));
  return {
    tracker_exists: true, ...base, open_count: openApps.length,
    drafted_count: openApps.filter((r) => r._norm_status === "drafted").length,
    final_count: rows.length - openApps.length,
    open_applications: openApps.map((r) => ({
      company: r.company, role: r.role, status: r._norm_status, date: r.date || null,
      outcome_exists: fs.existsSync(outcomePathFor(paths, r.company, r.role)),
    })),
  };
}

function statusRank(status) { return { drafted: 0, applied: 1, interview: 2, offer: 3 }[status] ?? 4; }
function isContradictingPair(a, b) {
  const pair = new Set([a, b]);
  return pair.has("rejected") && (pair.has("offer") || pair.has("interview") || pair.has("hired"));
}
function isContradictingCurrent(currentStatus, proposedStatus) {
  if (isFinalStatus(currentStatus)) return currentStatus !== proposedStatus;
  return currentStatus === "offer" && ["rejected", "interview", "applied"].includes(proposedStatus);
}
function buildSanitizedNote(dateStr, signal, subject) {
  return sanitizeTrackerNote(`${dateStr} email-sync: ${signal} (${subject})`);
}
function conflictRecord(app, reason, events) {
  return {
    company: app.company, role: app.role, current_status: app._norm_status, reason,
    messages: events.map((ev) => ({
      message_id: ev.msgId, signal: ev.classification.signal, proposed_status: ev.classification.proposed_status,
      subject: String(ev.msg.subject ?? ""), from: String(ev.msg.from ?? ""), date: ev.emailDate,
    })),
  };
}

function proposeUpdates(rootDir = process.cwd(), messages = [], opts = {}) {
  const paths = workspacePaths(rootDir);
  const today = parseIsoDate(opts.today) ?? todayIso();
  const since = parseIsoDate(opts.since);
  const companyFilter = opts.company ? normalizeCompany(opts.company) : null;

  if (!fs.existsSync(paths.trackerCsv)) {
    return {
      tracker_exists: false, today, scanned: 0, skipped_processed: 0,
      proposals: [], offers_needing_decision: [], conflicts: [],
      unmatched: [], ignored: [], stale: [], processed_ids: [],
    };
  }
  if (!Array.isArray(messages)) throw new Error("messages must be an array of message objects");

  const processedSet = new Set(loadState(rootDir).state.processed_message_ids);
  const { rows } = readTrackerIndexed(paths.trackerCsv);
  const filterCompany = (list) => (companyFilter ? list.filter((r) => normalizeCompany(r.company) === companyFilter) : list);
  const openApps = filterCompany(rows.filter((r) => !isFinalStatus(r._norm_status)));
  const finalApps = filterCompany(rows.filter((r) => isFinalStatus(r._norm_status)));

  let scanned = 0;
  let skippedProcessed = 0;
  const seenInBatch = new Set();
  const matchedByRow = new Map();
  const unmatched = [];
  const ignored = [];
  const conflicts = [];
  const safeProcessedIds = [];

  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    const msgId = typeof msg.id === "string" ? msg.id.trim() : "";
    if (!msgId) continue;
    if (processedSet.has(msgId) || seenInBatch.has(msgId)) { skippedProcessed += 1; continue; }
    seenInBatch.add(msgId);
    const emailDate = normalizeEmailDate(msg.date) ?? today;
    if (since && emailDate < since) continue;
    scanned += 1;

    const classification = classifyMessage(msg);
    const openMatch = matchApplications(msg, openApps);
    const subject = String(msg.subject ?? "");
    const from = String(msg.from ?? "");

    if (openMatch.status === "ambiguous") {
      unmatched.push({
        message_id: msgId, from, subject, date: emailDate, signal: classification?.signal ?? null, reason: "ambiguous",
        candidates: openMatch.matches.map((m) => ({ company: m.company, role: m.role, status: m._norm_status })),
      });
      safeProcessedIds.push(msgId);
      continue;
    }

    if (openMatch.status === "none") {
      if (classification && classification.signal !== "ack") {
        const finalMatch = matchApplications(msg, finalApps);
        if (finalMatch.status === "matched" && isContradictingCurrent(finalMatch.app._norm_status, classification.proposed_status)) {
          conflicts.push(conflictRecord(
            finalMatch.app,
            `signal '${classification.signal}' (${classification.proposed_status}) contradicts final status '${finalMatch.app._norm_status}'`,
            [{ msg, msgId, emailDate, classification }]
          ));
          continue;
        }
      }
      if (classification) unmatched.push({ message_id: msgId, from, subject, date: emailDate, signal: classification.signal, reason: "no_match" });
      else ignored.push({ message_id: msgId, subject, reason: "no_signal" });
      safeProcessedIds.push(msgId);
      continue;
    }

    const app = openMatch.app;
    if (!classification) { ignored.push({ message_id: msgId, subject, reason: "no_signal" }); safeProcessedIds.push(msgId); continue; }
    if (classification.signal === "ack" && app._norm_status !== "drafted") {
      ignored.push({ message_id: msgId, subject, reason: "ack_on_submitted_application" });
      safeProcessedIds.push(msgId);
      continue;
    }
    if (!matchedByRow.has(app.row_index)) matchedByRow.set(app.row_index, { app, events: [] });
    matchedByRow.get(app.row_index).events.push({ msg, msgId, emailDate, classification, matchedOn: openMatch.matchedOn });
  }

  const proposals = [];
  const activeRowIndexes = new Set();
  for (const { app, events } of matchedByRow.values()) {
    const currentStatus = app._norm_status;
    activeRowIndexes.add(app.row_index);
    const currentConflict = events.find((ev) => isContradictingCurrent(currentStatus, ev.classification.proposed_status));
    if (currentConflict) {
      conflicts.push(conflictRecord(app, `signal '${currentConflict.classification.signal}' (${currentConflict.classification.proposed_status}) contradicts current status '${currentStatus}'`, events));
      continue;
    }
    const hasBatchConflict = events.some((a, i) => events.slice(i + 1).some((b) => isContradictingPair(a.classification.proposed_status, b.classification.proposed_status)));
    if (hasBatchConflict) {
      conflicts.push(conflictRecord(app, "conflicting signals received in the same batch", events));
      continue;
    }

    events.sort((a, b) => (statusRank(b.classification.proposed_status) - statusRank(a.classification.proposed_status)) || b.emailDate.localeCompare(a.emailDate));
    const chosen = events[0];
    const earliestDate = events.reduce((min, ev) => (ev.emailDate < min ? ev.emailDate : min), chosen.emailDate);
    const outPath = outcomePathFor(paths, app.company, app.role);
    const dateChanged = currentStatus === "drafted";
    const messageIds = events.map((ev) => ev.msgId);

    proposals.push({
      row_index: app.row_index, message_id: chosen.msgId, message_ids: messageIds,
      company: app.company, role: app.role, signal: chosen.classification.signal,
      matched_phrase: chosen.classification.matched_phrase, matched_on: chosen.matchedOn,
      current_status: currentStatus, proposed_status: chosen.classification.proposed_status,
      current_date: app.date || null, proposed_date: dateChanged ? earliestDate : null, date_changed: dateChanged,
      email_date: chosen.emailDate, from: String(chosen.msg.from ?? ""), subject: String(chosen.msg.subject ?? ""),
      stage_hint: chosen.classification.stage_hint, needs_decision: chosen.classification.signal === "offer",
      suspicious: events.some((ev) => ev.classification.suspicious), outcome_path: outPath,
      outcome_exists: fs.existsSync(outPath),
      sanitized_note: buildSanitizedNote(chosen.emailDate, chosen.classification.signal, chosen.msg.subject),
    });
    safeProcessedIds.push(...messageIds);
  }

  const stale = [];
  for (const app of openApps) {
    if (app._norm_status === "drafted" || activeRowIndexes.has(app.row_index)) continue;
    const lastDate = lastActivityDate(app, outcomePathFor(paths, app.company, app.role));
    const daysQuiet = lastDate ? daysBetweenIso(lastDate, today) : null;
    if (daysQuiet !== null && daysQuiet >= STALE_DAYS) {
      stale.push({ company: app.company, role: app.role, status: app._norm_status, last_activity: lastDate, days_quiet: daysQuiet });
    }
  }

  return {
    tracker_exists: true, today, scanned, skipped_processed: skippedProcessed, proposals,
    offers_needing_decision: proposals.filter((p) => p.needs_decision),
    conflicts, unmatched, ignored, stale, processed_ids: [...new Set(safeProcessedIds)],
  };
}

function splitCsvLinesWithRaw(text) {
  const spans = [];
  let start = 0;
  let inQuotes = false;
  let fieldStart = true;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') i += 1;
        else inQuotes = false;
      }
      continue;
    }
    if (ch === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
    } else if (ch === ",") {
      fieldStart = true;
    } else if (ch === "\r" && text[i + 1] === "\n") {
      spans.push({ raw: text.slice(start, i), eol: "\r\n" });
      i += 1;
      start = i + 1;
      fieldStart = true;
    } else if (ch === "\n" || ch === "\r") {
      spans.push({ raw: text.slice(start, i), eol: ch });
      start = i + 1;
      fieldStart = true;
    } else {
      fieldStart = false;
    }
  }
  if (start < text.length) {
    spans.push({ raw: text.slice(start), eol: "" });
  }
  return spans;
}

function formatCsvField(value) {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function renderMinimalOutcome(company, role) {
  return [
    `# Outcome: ${company} - ${role}`,
    "",
    "**Status:** in_progress",
    "",
    "**Date resolved:** YYYY-MM-DD",
    "",
    "## Interview stages reached",
    "- [ ] Phone screen",
    "- [ ] Technical interview",
    "- [ ] Case interview",
    "- [ ] Final round",
    "- [ ] Offer received",
    "",
    "## Notes",
    "",
  ].join("\n");
}

function updateOutcomeFile(outcomePath, item, today) {
  let content = fs.existsSync(outcomePath)
    ? fs.readFileSync(outcomePath, "utf8")
    : renderMinimalOutcome(item.company, item.role);

  if (item.stage_hint) {
    const escaped = item.stage_hint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const boxRe = new RegExp(`^- \\[ \\] (${escaped})\\b.*$`, "mi");
    if (boxRe.test(content)) content = content.replace(boxRe, `- [x] $1 (${item.email_date || today})`);
  }
  if (item.proposed_status === "rejected") {
    content = content.replace(/^\*\*Status:\*\*.*$/m, "**Status:** rejected");
    content = content.replace(/^\*\*Date resolved:\*\*.*$/m, `**Date resolved:** ${item.email_date || today}`);
  }

  const summaries = {
    offer: "Offer extended (tracker set to offer; record accept/decline manually)",
    ack: "Application acknowledgement received",
    assessment: "Assessment invitation received",
    interview: "Interview update received",
    rejection: "Rejection received",
  };
  const summary = summaries[item.signal] ?? `Status updated to ${item.proposed_status}`;
  const cleanSubject = String(item.subject ?? "").replace(/[\r\n]+/g, " ").trim();
  const cleanFrom = String(item.from ?? "").replace(/[\r\n]+/g, " ").trim();
  const noteLine = `- ${today} (via email-sync): ${summary}. Source: "${cleanSubject}" from ${cleanFrom}, ${item.email_date || today}.`;
  const commentMatch = /\n(<!--[\s\S]*?-->\s*)$/.exec(content);
  content = commentMatch
    ? `${content.slice(0, commentMatch.index).replace(/\s*$/, "")}\n${noteLine}\n\n${commentMatch[1]}`
    : `${content.replace(/\s*$/, "")}\n${noteLine}\n`;
  writeFileAtomic(outcomePath, content);
}

function findTrackerRow(dataSpanIndexes, colIndex, item) {
  const targetCompany = normalizeCompany(item.company);
  const targetRole = String(item.role ?? "").normalize("NFC").trim().toLowerCase();
  const compOf = (entry) => normalizeCompany(entry.cols[colIndex.get("company")] ?? "");
  const roleOf = (entry) => String(entry.cols[colIndex.get("role")] ?? "").normalize("NFC").trim().toLowerCase();

  if (Number.isInteger(item.row_index) && dataSpanIndexes[item.row_index]) {
    const cand = dataSpanIndexes[item.row_index];
    if (compOf(cand) === targetCompany && roleOf(cand) === targetRole) return cand;
  }
  const matches = dataSpanIndexes.filter((entry) =>
    compOf(entry) === targetCompany &&
    roleOf(entry) === targetRole &&
    !isFinalStatus(entry.cols[colIndex.get("status")] ?? "")
  );
  return matches.length === 1 ? matches[0] : null;
}

function applyApproved(rootDir = process.cwd(), approvedInput = [], opts = {}) {
  const paths = workspacePaths(rootDir);
  const today = parseIsoDate(opts.today) ?? todayIso();
  const isEnvelope = approvedInput && typeof approvedInput === "object" && !Array.isArray(approvedInput);
  const approved = isEnvelope ? (approvedInput.approved ?? []) : approvedInput;
  const extraProcessed = [
    ...(Array.isArray(opts.processedIds) ? opts.processedIds : []),
    ...(isEnvelope && Array.isArray(approvedInput.processed_ids) ? approvedInput.processed_ids : []),
  ].filter((id) => typeof id === "string" && id.trim());

  if (!Array.isArray(approved)) throw new Error("approved must be an array of approved proposal objects");
  for (const item of approved) {
    const proposed = normalizeStatus(item?.proposed_status);
    if (proposed === "hired" || proposed === "offer_declined") {
      throw new Error(`email-sync refuses to write '${proposed}'; record offer acceptance or decline manually`);
    }
  }

  const { state } = loadState(rootDir);
  if (approved.length === 0 && extraProcessed.length === 0) {
    return { written: [], skipped: [], state_updated: false, last_sync: state.last_sync, processed_count: state.processed_message_ids.length };
  }
  if (approved.length > 0 && !fs.existsSync(paths.trackerCsv)) throw new Error(`${paths.trackerCsv} not found`);

  const processedSet = new Set(state.processed_message_ids);
  const written = [];
  const skipped = [];

  if (approved.length > 0) {
    let rawText;
    try { rawText = UTF8_FATAL.decode(fs.readFileSync(paths.trackerCsv)); }
    catch { throw new Error(`${paths.trackerCsv} is not valid UTF-8`); }
    const hasBom = rawText.startsWith("\uFEFF");
    const spans = splitCsvLinesWithRaw(hasBom ? rawText.slice(1) : rawText);
    if (spans.length === 0) throw new Error(`${paths.trackerCsv} is empty`);

    const headerCols = parseCsvRows(spans[0].raw)[0].map((h) => h.trim().toLowerCase());
    const colIndex = new Map(headerCols.map((name, idx) => [name, idx]));
    for (const req of ["date", "company", "role", "status", "notes"]) {
      if (!colIndex.has(req)) throw new Error(`${paths.trackerCsv} is missing required column '${req}'`);
    }

    const dataSpanIndexes = [];
    for (let i = 1; i < spans.length; i++) {
      const cols = parseCsvRows(spans[i].raw)[0] ?? [];
      if (!cols.every((c) => !String(c ?? "").trim())) dataSpanIndexes.push({ spanIdx: i, cols });
    }

    let csvDirty = false;
    for (const item of approved) {
      if (!item || typeof item !== "object") continue;
      const itemIds = [
        ...(Array.isArray(item.message_ids) ? item.message_ids : []),
        ...(typeof item.message_id === "string" ? [item.message_id] : []),
      ].map((id) => id.trim()).filter(Boolean);

      if (itemIds.length > 0 && itemIds.every((id) => processedSet.has(id))) {
        skipped.push({ company: item.company ?? null, role: item.role ?? null, reason: "already_processed" });
        continue;
      }

      const matchEntry = findTrackerRow(dataSpanIndexes, colIndex, item);
      if (!matchEntry) {
        skipped.push({ company: item.company ?? null, role: item.role ?? null, reason: "tracker_row_not_found" });
        continue;
      }

      const cols = [...matchEntry.cols];
      while (cols.length < headerCols.length) cols.push("");
      const currentStatus = normalizeStatus(cols[colIndex.get("status")]);
      const proposedStatus = normalizeStatus(item.proposed_status);
      if (isContradictingCurrent(currentStatus, proposedStatus)) {
        skipped.push({ company: item.company ?? null, role: item.role ?? null, reason: `conflict_${currentStatus}_vs_${proposedStatus}` });
        continue;
      }

      const emailDate = normalizeEmailDate(item.email_date) ?? today;
      const previousDate = cols[colIndex.get("date")];
      const updatedDate = currentStatus === "drafted"
        ? (parseIsoDate(item.submission_date) ?? parseIsoDate(item.proposed_date) ?? emailDate)
        : previousDate;
      if (currentStatus === "drafted") cols[colIndex.get("date")] = updatedDate;

      cols[colIndex.get("status")] = proposedStatus;
      const noteChunk = buildSanitizedNote(emailDate, item.signal ?? proposedStatus, item.subject ?? "");
      const existingNote = sanitizeTrackerNote(cols[colIndex.get("notes")]);
      cols[colIndex.get("notes")] = existingNote ? `${existingNote}; ${noteChunk}` : noteChunk;

      const modified = new Set([colIndex.get("status"), colIndex.get("notes")]);
      if (currentStatus === "drafted") modified.add(colIndex.get("date"));
      spans[matchEntry.spanIdx].raw = cols.map((val, idx) => (modified.has(idx) ? sanitizeTrackerNote(val) : formatCsvField(val))).join(",");
      csvDirty = true;

      const company = cols[colIndex.get("company")];
      const role = cols[colIndex.get("role")];
      const outPath = outcomePathFor(paths, company, role);
      updateOutcomeFile(outPath, {
        company, role, signal: item.signal ?? proposedStatus, proposed_status: proposedStatus,
        email_date: emailDate, subject: item.subject ?? "", from: item.from ?? "", stage_hint: item.stage_hint ?? null,
      }, today);

      for (const id of itemIds) processedSet.add(id);
      written.push({
        company, role, signal: item.signal ?? proposedStatus,
        previous_status: currentStatus, new_status: proposedStatus,
        previous_date: previousDate || null, new_date: updatedDate || null, outcome_path: outPath,
      });
    }

    if (csvDirty) {
      writeFileAtomic(paths.trackerCsv, `${hasBom ? "\uFEFF" : ""}${spans.map((s) => s.raw + s.eol).join("")}`);
    }
  }

  for (const id of extraProcessed) processedSet.add(id);
  const nextState = { last_sync: today, processed_message_ids: [...processedSet] };
  writeJsonAtomic(stateFilePath(rootDir), nextState);
  return { written, skipped, state_updated: true, last_sync: nextState.last_sync, processed_count: nextState.processed_message_ids.length };
}

function parseCliArgs(argv) {
  const opts = { cmd: argv[0], root: process.cwd(), messages: null, approved: null, processed: null, company: null, since: null, today: todayIso() };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") opts.root = argv[++i];
    else if (arg === "--messages") opts.messages = argv[++i];
    else if (arg === "--approved") opts.approved = argv[++i];
    else if (arg === "--processed") opts.processed = argv[++i];
    else if (arg === "--company") opts.company = argv[++i];
    else if (arg === "--since") opts.since = argv[++i];
    else if (arg === "--today") opts.today = argv[++i];
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

function main(argv = process.argv.slice(2)) {
  if (!argv.length || !["status", "propose", "apply"].includes(argv[0])) {
    console.error("usage: node email-sync.js <status|propose|apply> [--root <dir>] [--messages <json>] [--approved <json>] [--processed <json>] [--company <name>] [--since <YYYY-MM-DD>]");
    return 2;
  }
  try {
    const opts = parseCliArgs(argv);
    if (opts.cmd === "status") { console.log(JSON.stringify(getStatus(opts.root), null, 2)); return 0; }
    if (opts.cmd === "propose") {
      if (!opts.messages) throw new Error("propose needs --messages <json>");
      console.log(JSON.stringify(proposeUpdates(opts.root, readJsonFile(path.resolve(opts.messages)), { company: opts.company, since: opts.since, today: opts.today }), null, 2));
      return 0;
    }
    if (!opts.approved) throw new Error("apply needs --approved <json>");
    const processedIds = opts.processed ? readJsonFile(path.resolve(opts.processed)) : undefined;
    console.log(JSON.stringify(applyApproved(opts.root, readJsonFile(path.resolve(opts.approved)), { processedIds, today: opts.today }), null, 2));
    return 0;
  } catch (err) {
    console.error(`email-sync: ${err.message}`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = { getStatus, classifyMessage, proposeUpdates, applyApproved, normalizeCompany };
