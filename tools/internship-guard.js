#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:path, ./lib/fs-utils
 * [OUTPUT]: exports parseInternshipFields, detectRedFlags, parseProfilePreferences, checkProfileConflicts, evaluateInternship, main; CLI for internship metadata, scam red-flag detection, and student profile conflict checks
 * [POS]: student-safety and eligibility guard under tools/ called by ats-search.js, mcp/server.js, and pk-internships workflows
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { stripBom, workspacePaths } = require("./lib/fs-utils");

const INTERN_TITLE_RE =
  /\b(?:intern(?:ship)?|co-?op|apprentice(?:ship)?|trainee|summer\s+analyst|working\s+student|student\s+(?:developer|engineer|researcher|analyst)|fellow(?:ship)?)\b/i;

const MONTH_NAMES = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const SEASON_MONTHS = {
  spring: [3, 4, 5],
  summer: [5, 6, 7, 8],
  fall: [9, 10, 11],
  autumn: [9, 10, 11],
  winter: [12, 1, 2],
  q1: [1, 2, 3],
  q2: [4, 5, 6],
  q3: [7, 8, 9],
  q4: [10, 11, 12],
};

const CURRENCY_TOKEN_MAP = new Map([
  ["inr", "INR"], ["rs", "INR"], ["rs.", "INR"], ["₹", "INR"],
  ["usd", "USD"], ["us$", "USD"], ["$", "USD"],
  ["eur", "EUR"], ["€", "EUR"],
  ["gbp", "GBP"], ["£", "GBP"],
  ["cad", "CAD"], ["ca$", "CAD"], ["c$", "CAD"],
  ["aud", "AUD"], ["a$", "AUD"],
  ["sgd", "SGD"], ["s$", "SGD"],
]);

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.in",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "proton.me",
  "protonmail.com",
  "rediffmail.com",
]);

const EXAMPLE_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "test.com",
]);

const RED_FLAG_RULES = [
  {
    code: "registration_fee",
    severity: "high",
    label: "Asks for registration, training, onboarding, or application fee",
    regex:
      /\b(?:registration|application|training|onboarding|enrollment|enrolment|course|processing|certification)\s+fee\b|\bpay(?:ment)?\s+(?:required\s+)?(?:to\s+(?:apply|join|register|start)|(?:rs\.?|inr|usd|\$|₹|€|£)\s*\d+)/i,
  },
  {
    code: "security_deposit",
    severity: "high",
    label: "Requests a security, refundable, equipment, or kit deposit",
    regex:
      /\b(?:security|refundable|equipment|laptop|starter\s+kit|kit|bond)\s+deposit\b|\bdeposit\s+(?:required|of\s+(?:rs\.?|inr|usd|\$|₹|€|£)?\s*\d+)/i,
  },
  {
    code: "certificate_only",
    severity: "high",
    label: "Offers certificate or exposure only instead of clear compensation terms",
    regex:
      /\b(?:certificate[\s-]+only|only\s+(?:a\s+)?certificate|unpaid\b[^.\n]{0,40}\bcertificate|for\s+exposure\s+only|experience\s+only\s*[,;.]?\s*no\s+(?:pay|stipend))\b/i,
  },
  {
    code: "commission_only",
    severity: "medium",
    label: "Commission-only or zero fixed stipend compensation",
    regex:
      /\b(?:commission[\s-]+only|purely\s+commission|performance[\s-]+based\s+(?:only|stipend)|no\s+fixed\s+(?:stipend|salary|pay)|variable\s+pay\s+only)\b/i,
  },
  {
    code: "messaging_only_apply",
    severity: "high",
    label: "Directs applicants to apply solely via Telegram or WhatsApp",
    regex:
      /\b(?:apply|send\s+(?:your\s+)?(?:cv|resume)|dm|message|contact\s+us)\s+(?:only\s+)?(?:on|via|through)\s+(?:telegram|whatsapp)\b|\b(?:t\.me|chat\.whatsapp\.com|wa\.me)\/\S+/i,
  },
];

function snippetAround(text, matchIndex, matchLen = 0) {
  const start = Math.max(0, matchIndex - 24);
  const end = Math.min(text.length, matchIndex + matchLen + 48);
  return text.slice(start, end).replace(/\s+/g, " ").trim().slice(0, 120);
}

function normalizeCurrency(rawToken) {
  if (!rawToken) return null;
  const key = String(rawToken).trim().toLowerCase();
  return CURRENCY_TOKEN_MAP.get(key) || null;
}

function parseAmountNumber(rawNum, suffix) {
  const cleaned = String(rawNum ?? "").replace(/,/g, "").trim();
  const base = Number(cleaned);
  if (!Number.isFinite(base) || base < 0) return null;
  const unit = String(suffix ?? "").trim().toLowerCase();
  if (unit === "k") return Math.round(base * 1000);
  if (unit === "l" || unit === "lac" || unit === "lakh" || unit === "lakhs") {
    return Math.round(base * 100_000);
  }
  return Math.round(base * 100) / 100;
}

function parsePeriod(rawPeriod) {
  if (!rawPeriod) return null;
  const p = String(rawPeriod).toLowerCase();
  if (/(?:month|mo|pm|p\.m\.)/.test(p)) return "month";
  if (/(?:week|wk)/.test(p)) return "week";
  if (/(?:hour|hr)/.test(p)) return "hour";
  if (/(?:year|yr|annum|pa|p\.a\.)/.test(p)) return "year";
  if (/(?:total|fixed|lump)/.test(p)) return "lump";
  return null;
}

function normalizeToMonthly(amount, period, hoursPerWeek) {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return null;
  if (period === "month") return Math.round(amount);
  if (period === "week") return Math.round(amount * 4);
  if (period === "year") return Math.round(amount / 12);
  if (period === "hour") {
    const hrs = Number.isFinite(hoursPerWeek) && hoursPerWeek > 0 ? hoursPerWeek : 40;
    return Math.round(amount * hrs * 4);
  }
  return null;
}

function parseStipend(text, hoursPerWeek) {
  const unpaidExplicit =
    /\b(?:unpaid(?:\s+internship|\s+role|\s+position)?|no\s+(?:stipend|pay|compensation|salary)|without\s+(?:pay|stipend|compensation)|0\s*(?:inr|usd|rs\.?|₹|\$)\s*(?:\/\s*(?:mo|month))?)\b/i.test(text);

  const amountRe =
    /(?:(?:stipend|pay|salary|compensation)\s*[:\-]?\s*)?(INR|USD|EUR|GBP|CAD|AUD|SGD|US\$|CA\$|RS\.?|₹|\$|€|£)\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|lac|lakh|lakhs)?(?:\s*(?:-|–|to)\s*(?:INR|USD|EUR|GBP|CAD|AUD|SGD|US\$|CA\$|RS\.?|₹|\$|€|£)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|lac|lakh|lakhs)?)?\s*(?:(?:\/|per\s+)?(month|mo|pm|p\.m\.|week|wk|hour|hr|year|yr|annum|pa|p\.a\.)|total|fixed)?/gi;

  let best = null;
  for (const m of text.matchAll(amountRe)) {
    const context = text.slice(Math.max(0, m.index - 24), Math.min(text.length, m.index + m[0].length + 24));
    const hasCompWord = /\b(?:stipend|pay|salary|compensation|wage|per\s+(?:month|week|hour)|\/\s*(?:mo|month|wk|hr|yr)|pm|p\.m\.)\b/i.test(context);
    const hasPeriod = Boolean(m[6]);
    if (!hasCompWord && !hasPeriod) continue;
    // Skip fee/deposit mentions so they are never mistaken for stipends.
    if (/\b(?:fee|deposit|cost|charge|tuition)\b/i.test(context)) continue;

    const currency = normalizeCurrency(m[1]);
    const min = parseAmountNumber(m[2], m[3]);
    const max = m[4] ? parseAmountNumber(m[4], m[5] || m[3]) : min;
    const period = parsePeriod(m[6]) || (hasCompWord ? "month" : null);
    if (min === null || max === null || min === 0 && max === 0 && unpaidExplicit) continue;
    best = {
      stipend_min: Math.min(min, max),
      stipend_max: Math.max(min, max),
      currency,
      stipend_period: period,
      stipend_monthly_min: normalizeToMonthly(Math.min(min, max), period, hoursPerWeek),
      stipend_monthly_max: normalizeToMonthly(Math.max(min, max), period, hoursPerWeek),
      paid: true,
    };
    break;
  }

  if (best) return best;
  if (unpaidExplicit) {
    return {
      stipend_min: 0,
      stipend_max: 0,
      currency: null,
      stipend_period: null,
      stipend_monthly_min: 0,
      stipend_monthly_max: 0,
      paid: false,
    };
  }
  const paidMention = /\bpaid\s+(?:internship|role|co-?op|position)\b/i.test(text);
  return {
    stipend_min: null,
    stipend_max: null,
    currency: null,
    stipend_period: null,
    stipend_monthly_min: null,
    stipend_monthly_max: null,
    paid: paidMention ? true : null,
  };
}

function parseHoursPerWeek(text) {
  const m = /\b(\d{1,2})\s*(?:-|to|–)?\s*(\d{1,2})?\s*(?:hrs?|hours?)\s*(?:\/|per|a)\s*(?:week|wk)\b/i.exec(text);
  if (m) {
    const val = m[2] ? Number(m[2]) : Number(m[1]);
    if (val >= 1 && val <= 80) return { hours_per_week: val, hours_inferred: false };
  }
  if (/\bfull[\s-]+time\b/i.test(text)) return { hours_per_week: 40, hours_inferred: true };
  if (/\bpart[\s-]+time\b/i.test(text)) return { hours_per_week: 20, hours_inferred: true };
  return { hours_per_week: null, hours_inferred: false };
}

function parseWorkMode(text, location = "") {
  const combined = `${location}\n${text}`;
  if (/\bhybrid\b/i.test(combined)) return "hybrid";
  if (/\b(?:remote|work\s+from\s+home|wfh|distributed)\b/i.test(combined)) return "remote";
  if (/\b(?:on[\s-]?site|in[\s-]?office|in[\s-]?person)\b/i.test(combined)) return "onsite";
  return null;
}

function parseDurationMonths(text) {
  const monthMatch =
    /\b(\d{1,2})(?:\s*(?:-|–|to)\s*(\d{1,2}))?(?:\s*|-|–)(?:months?|mo)\b/i.exec(text);
  if (monthMatch) {
    const num = Number(monthMatch[2] || monthMatch[1]);
    if (num >= 1 && num <= 24) return num;
  }
  const weekMatch =
    /\b(\d{1,2})(?:\s*(?:-|–|to)\s*(\d{1,2}))?(?:\s*|-|–)(?:weeks?|wks?)\b/i.exec(text);
  if (weekMatch) {
    const weeks = Number(weekMatch[2] || weekMatch[1]);
    if (weeks >= 2 && weeks <= 104) return Math.round((weeks / 4.33) * 10) / 10;
  }
  return null;
}

function parseStartWindow(text) {
  const season = /\b(spring|summer|fall|autumn|winter|q[1-4])\s+(20\d{2})\b/i.exec(text);
  if (season) return `${season[1][0].toUpperCase()}${season[1].slice(1).toLowerCase()} ${season[2]}`;
  const monthYear =
    /\b(?:start(?:ing|s)?\s*(?:date|in|from)?\s*[:\-]?\s*)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2})\b/i.exec(text);
  if (monthYear) {
    const label = monthYear[1][0].toUpperCase() + monthYear[1].slice(1).toLowerCase();
    return `${label} ${monthYear[2]}`;
  }
  if (/\b(?:immediate\s+(?:joining|start)|start\s+immediately|asap)\b/i.test(text)) {
    return "Immediate";
  }
  return null;
}

function parseEligibleBatches(text) {
  const years = new Set();
  const patterns = [
    /\b(?:class|batch)\s*(?:of|:)?\s*((?:20\d{2})(?:\s*(?:\/|,|&|and|or|-)\s*20\d{2})*)/gi,
    /\bgraduat(?:ing|ion|es?)\s*(?:in|by|class\s+of|between)?\s*((?:20\d{2})(?:\s*(?:\/|,|&|and|or|-|to)\s*20\d{2})*)/gi,
    /\b((?:20\d{2})(?:\s*(?:\/|,|&|and|or)\s*20\d{2})*)\s*(?:batch|graduates?|pass[\s-]?outs?|grads?)\b/gi,
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      for (const y of m[1].matchAll(/20\d{2}/g)) {
        const num = Number(y[0]);
        if (num >= 2020 && num <= 2040) years.add(num);
      }
    }
  }
  return [...years].sort((a, b) => a - b);
}

function parsePpo(text) {
  if (/\b(?:no\s+ppo|no\s+return\s+offer|no\s+conversion)\b/i.test(text)) return false;
  if (/\b(?:ppo|pre[\s-]+placement\s+offer|return\s+offer|convert(?:ed|s|ing)?\s+to\s+full[\s-]+time|full[\s-]+time\s+conversion|conversion\s+opportunity)\b/i.test(text)) {
    return true;
  }
  return null;
}

function parseInternshipFields(posting = {}) {
  const title = String(posting.title ?? "");
  const location = String(posting.location ?? "");
  const body = String(posting.description ?? posting.text ?? "");
  const combined = `${title}\n${location}\n${body}`.trim();

  const hours = parseHoursPerWeek(combined);
  const stipend = parseStipend(combined, hours.hours_per_week);
  const isIntern =
    posting.is_internship === true ||
    INTERN_TITLE_RE.test(title) ||
    /\b(?:internship|co-?op|apprenticeship)\b/i.test(String(posting.employment_type ?? "")) ||
    /\bthis\s+(?:is\s+an?\s+)?internship\b/i.test(body);

  return {
    is_internship: isIntern,
    stipend_min: posting.stipend_min ?? stipend.stipend_min,
    stipend_max: posting.stipend_max ?? stipend.stipend_max,
    currency: posting.currency ?? stipend.currency,
    stipend_period: posting.stipend_period ?? stipend.stipend_period,
    stipend_monthly_min: posting.stipend_monthly_min ?? stipend.stipend_monthly_min,
    stipend_monthly_max: posting.stipend_monthly_max ?? stipend.stipend_monthly_max,
    paid: typeof posting.paid === "boolean" ? posting.paid : stipend.paid,
    work_mode: posting.work_mode ?? parseWorkMode(combined, location),
    duration_months: posting.duration_months ?? parseDurationMonths(combined),
    hours_per_week: posting.hours_per_week ?? hours.hours_per_week,
    hours_inferred: hours.hours_inferred,
    start_window: posting.start_window ?? parseStartWindow(combined),
    eligible_batches: Array.isArray(posting.eligible_batches)
      ? [...new Set(posting.eligible_batches.map(Number).filter((n) => n >= 2020 && n <= 2040))].sort((a, b) => a - b)
      : parseEligibleBatches(combined),
    ppo: typeof posting.ppo === "boolean" ? posting.ppo : parsePpo(combined),
  };
}

function detectRedFlags(posting = {}, fields = parseInternshipFields(posting), options = {}) {
  const title = String(posting.title ?? "");
  const body = String(posting.description ?? posting.text ?? "");
  const combined = `${title}\n${body}`;
  const flags = [];
  const seen = new Set();

  function addFlag(code, severity, label, evidence) {
    if (seen.has(code)) return;
    seen.add(code);
    flags.push({ code, severity, label, evidence: String(evidence ?? "").slice(0, 120) });
  }

  for (const rule of RED_FLAG_RULES) {
    const m = rule.regex.exec(combined);
    if (m) {
      addFlag(rule.code, rule.severity, rule.label, snippetAround(combined, m.index, m[0].length));
    }
  }

  if (fields.paid === false && (fields.hours_per_week !== null && fields.hours_per_week >= 35)) {
    addFlag(
      "unpaid_full_time",
      "medium",
      "Unpaid full-time internship commitment",
      `paid=false, hours_per_week=${fields.hours_per_week}`
    );
  }

  const emailSource = [posting.contact_email, combined].filter(Boolean).join("\n");
  for (const m of emailSource.matchAll(/\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g)) {
    const domain = m[1].toLowerCase();
    if (EXAMPLE_DOMAINS.has(domain)) continue;
    if (FREE_EMAIL_DOMAINS.has(domain)) {
      addFlag(
        "free_email_recruiter",
        "medium",
        "Recruiter contact uses a free personal email provider",
        m[0].toLowerCase()
      );
      break;
    }
  }

  const massCount = Number(options.duplicate_city_count ?? posting.duplicate_city_count ?? 0);
  if (Number.isFinite(massCount) && massCount >= 5) {
    addFlag(
      "mass_posting",
      "medium",
      "Same role posted across 5+ cities simultaneously (possible mass campaign)",
      `duplicate_city_count=${massCount}`
    );
  }

  return flags;
}

function parseProfilePreferences(markdown = "") {
  const text = stripBom(String(markdown ?? ""));
  const readLineValue = (labelRe) => {
    for (const line of text.split(/\r?\n/)) {
      const m = labelRe.exec(line.trim());
      if (m && m[1].trim()) return m[1].trim();
    }
    return null;
  };

  const batchRaw = readLineValue(/^-\s*Graduation\s+year(?:\s*\/\s*batch)?\s*:\s*(.*)$/i);
  const batchMatch = batchRaw ? /\b(20\d{2})\b/.exec(batchRaw) : null;
  const graduationYear = batchMatch ? Number(batchMatch[1]) : null;

  const examRaw = readLineValue(/^-\s*Exam\s+windows?\s*:\s*(.*)$/i);
  const examWindows = examRaw
    ? examRaw.split(/[;,]/).map((s) => s.trim()).filter(Boolean)
    : [];

  const durationRaw = readLineValue(/^-\s*Preferred\s+duration\s*:\s*(.*)$/i);
  let minMonths = null;
  let maxMonths = null;
  if (durationRaw) {
    const nums = [...durationRaw.matchAll(/\b(\d{1,2})\b/g)].map((m) => Number(m[1]));
    if (nums.length >= 2) {
      minMonths = Math.min(nums[0], nums[1]);
      maxMonths = Math.max(nums[0], nums[1]);
    } else if (nums.length === 1) {
      minMonths = nums[0];
      maxMonths = nums[0];
    }
  }

  const currencyRaw = readLineValue(/^-\s*Currency\s*:\s*(.*)$/i);
  const currency = normalizeCurrency(currencyRaw) || (currencyRaw ? currencyRaw.toUpperCase().slice(0, 3) : null);

  const stipendRaw = readLineValue(/^-\s*Minimum\s+monthly\s+stipend\s*:\s*(.*)$/i);
  let minStipend = null;
  let stipendCurrency = currency;
  if (stipendRaw) {
    const m = /(INR|USD|EUR|GBP|CAD|AUD|SGD|RS\.?|₹|\$|€|£)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|lac|lakh|lakhs)?/i.exec(stipendRaw);
    if (m) {
      minStipend = parseAmountNumber(m[2], m[3]);
      if (!stipendCurrency && m[1]) stipendCurrency = normalizeCurrency(m[1]);
    }
  }

  const ppoRaw = readLineValue(/^-\s*PPO\s+preference\s*:\s*(.*)$/i);
  let ppoPreference = null;
  if (ppoRaw) {
    if (/required|must/i.test(ppoRaw)) ppoPreference = "required";
    else if (/prefer/i.test(ppoRaw)) ppoPreference = "preferred";
    else ppoPreference = "any";
  }

  return {
    graduationYear,
    examWindows,
    minMonths,
    maxMonths,
    currency: stipendCurrency,
    minStipend,
    ppoPreference,
  };
}

function windowToMonthKeys(rawWindow) {
  if (!rawWindow) return [];
  const str = String(rawWindow).trim();
  const keys = new Set();

  const isoRange = /(20\d{2})-(\d{2})-\d{2}\s*(?:\.\.|to|-)\s*(20\d{2})-(\d{2})-\d{2}/i.exec(str);
  if (isoRange) {
    let y = Number(isoRange[1]);
    let m = Number(isoRange[2]);
    const endY = Number(isoRange[3]);
    const endM = Number(isoRange[4]);
    let guard = 0;
    while ((y < endY || (y === endY && m <= endM)) && guard < 24) {
      keys.add(`${y}-${String(m).padStart(2, "0")}`);
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
      guard++;
    }
    return [...keys];
  }

  const season = /\b(spring|summer|fall|autumn|winter|q[1-4])\s+(20\d{2})\b/i.exec(str);
  if (season) {
    const year = Number(season[2]);
    for (const month of SEASON_MONTHS[season[1].toLowerCase()] || []) {
      keys.add(`${year}-${String(month).padStart(2, "0")}`);
    }
    return [...keys];
  }

  const monthYear =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2})\b/i.exec(str);
  if (monthYear) {
    const month = MONTH_NAMES[monthYear[1].toLowerCase()];
    keys.add(`${monthYear[2]}-${String(month).padStart(2, "0")}`);
  }
  return [...keys];
}

function checkProfileConflicts(fields, profilePrefs = {}) {
  const conflicts = [];
  if (
    Number.isInteger(profilePrefs.graduationYear) &&
    Array.isArray(fields.eligible_batches) &&
    fields.eligible_batches.length > 0 &&
    !fields.eligible_batches.includes(profilePrefs.graduationYear)
  ) {
    conflicts.push({
      code: "batch_mismatch",
      severity: "block",
      message: `Eligible batches (${fields.eligible_batches.join(", ")}) exclude graduation year ${profilePrefs.graduationYear}.`,
    });
  }

  if (Number.isFinite(profilePrefs.minStipend) && profilePrefs.minStipend > 0) {
    if (fields.paid === false) {
      conflicts.push({
        code: "unpaid_vs_floor",
        severity: "block",
        message: `Posting is unpaid while profile minimum monthly stipend is ${profilePrefs.minStipend}${profilePrefs.currency ? ` ${profilePrefs.currency}` : ""}.`,
      });
    } else if (
      fields.stipend_monthly_max !== null &&
      (!profilePrefs.currency || !fields.currency || profilePrefs.currency === fields.currency) &&
      fields.stipend_monthly_max < profilePrefs.minStipend
    ) {
      conflicts.push({
        code: "below_min_stipend",
        severity: "warn",
        message: `Estimated monthly stipend max (${fields.stipend_monthly_max}${fields.currency ? ` ${fields.currency}` : ""}) is below profile floor (${profilePrefs.minStipend}${profilePrefs.currency ? ` ${profilePrefs.currency}` : ""}).`,
      });
    }
  }

  if (fields.start_window && Array.isArray(profilePrefs.examWindows) && profilePrefs.examWindows.length > 0) {
    const startMonths = new Set(windowToMonthKeys(fields.start_window));
    for (const exam of profilePrefs.examWindows) {
      const overlap = windowToMonthKeys(exam).filter((k) => startMonths.has(k));
      if (overlap.length > 0) {
        conflicts.push({
          code: "exam_window_overlap",
          severity: "warn",
          message: `Start window "${fields.start_window}" overlaps exam window "${exam}" (${overlap.join(", ")}).`,
        });
        break;
      }
    }
  }

  if (fields.duration_months !== null) {
    const tooShort = Number.isFinite(profilePrefs.minMonths) && fields.duration_months < profilePrefs.minMonths;
    const tooLong = Number.isFinite(profilePrefs.maxMonths) && fields.duration_months > profilePrefs.maxMonths;
    if (tooShort || tooLong) {
      conflicts.push({
        code: "duration_mismatch",
        severity: "warn",
        message: `Duration (${fields.duration_months} mo) is outside preferred range (${profilePrefs.minMonths ?? "?"}-${profilePrefs.maxMonths ?? "?"} mo).`,
      });
    }
  }

  if (profilePrefs.ppoPreference === "required" && fields.ppo === false) {
    conflicts.push({
      code: "ppo_missing",
      severity: "info",
      message: "Posting states no PPO / return offer while profile prefers PPO required.",
    });
  }

  return conflicts;
}

function evaluateInternship(posting = {}, profilePrefs = {}, options = {}) {
  const fields = parseInternshipFields(posting);
  const redFlags = detectRedFlags(posting, fields, options);
  const conflicts = checkProfileConflicts(fields, profilePrefs || {});
  const hasHigh = redFlags.some((f) => f.severity === "high");
  const hasMedium = redFlags.some((f) => f.severity === "medium");
  const hasBlockConflict = conflicts.some((c) => c.severity === "block");
  const hasWarnConflict = conflicts.some((c) => c.severity === "warn");

  let verdict = "ok";
  if (hasHigh) verdict = "reject";
  else if (hasMedium || hasBlockConflict || hasWarnConflict) verdict = "caution";

  return {
    verdict,
    fields,
    red_flags: redFlags,
    conflicts,
  };
}

function parseCliArgs(argv) {
  const opts = {
    inFile: null,
    profilePath: null,
    root: process.cwd(),
    batch: null,
    minStipend: null,
    currency: null,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--in") opts.inFile = argv[++i];
    else if (arg === "--profile") opts.profilePath = argv[++i];
    else if (arg === "--root") opts.root = argv[++i];
    else if (arg === "--batch") opts.batch = Number(argv[++i]);
    else if (arg === "--min-stipend") opts.minStipend = Number(argv[++i]);
    else if (arg === "--currency") opts.currency = argv[++i];
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else return { error: `unknown argument: ${arg}` };
  }
  return opts;
}

function readInput(inFile) {
  if (inFile) return fs.readFileSync(inFile, "utf8");
  return fs.readFileSync(0, "utf8");
}

function formatHuman(report) {
  const lines = [
    `internship-guard: ${report.verdict.toUpperCase()}`,
    `  internship: ${report.fields.is_internship}`,
    `  work_mode: ${report.fields.work_mode ?? "unknown"}`,
    `  paid: ${report.fields.paid === null ? "unknown" : report.fields.paid}`,
    `  stipend: ${report.fields.stipend_min ?? "?"}${report.fields.stipend_max && report.fields.stipend_max !== report.fields.stipend_min ? `-${report.fields.stipend_max}` : ""} ${report.fields.currency ?? ""} ${report.fields.stipend_period ? `/${report.fields.stipend_period}` : ""}`.trimEnd(),
    `  duration_months: ${report.fields.duration_months ?? "unknown"}`,
    `  start_window: ${report.fields.start_window ?? "unknown"}`,
    `  eligible_batches: ${report.fields.eligible_batches.length ? report.fields.eligible_batches.join(", ") : "unspecified"}`,
    `  ppo: ${report.fields.ppo === null ? "unknown" : report.fields.ppo}`,
  ];
  if (report.red_flags.length) {
    lines.push("  red_flags:");
    for (const flag of report.red_flags) {
      lines.push(`    - [${flag.severity}] ${flag.code}: ${flag.label}`);
    }
  }
  if (report.conflicts.length) {
    lines.push("  conflicts:");
    for (const conflict of report.conflicts) {
      lines.push(`    - [${conflict.severity}] ${conflict.code}: ${conflict.message}`);
    }
  }
  return lines.join("\n");
}

function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.error) {
    process.stderr.write(`internship-guard: ${opts.error}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write(
      "usage: node tools/internship-guard.js [--in <file>] [--profile <file> | --root <dir>] [--batch <year>] [--min-stipend <n>] [--currency <code>] [--json]\n"
    );
    return 0;
  }

  let raw;
  try {
    raw = readInput(opts.inFile);
  } catch (err) {
    process.stderr.write(`internship-guard: cannot read input: ${err.message}\n`);
    return 2;
  }

  let posting;
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    try {
      posting = JSON.parse(trimmed);
    } catch {
      posting = { text: raw };
    }
  } else {
    posting = { text: raw };
  }

  let prefs = {};
  const profilePath = opts.profilePath || path.join(workspacePaths(opts.root).jobSearch, "profile.md");
  if (fs.existsSync(profilePath)) {
    try {
      prefs = parseProfilePreferences(fs.readFileSync(profilePath, "utf8"));
    } catch {
      prefs = {};
    }
  }
  if (Number.isInteger(opts.batch)) prefs.graduationYear = opts.batch;
  if (Number.isFinite(opts.minStipend)) prefs.minStipend = opts.minStipend;
  if (opts.currency) prefs.currency = normalizeCurrency(opts.currency) || opts.currency.toUpperCase();

  const report = evaluateInternship(posting, prefs);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatHuman(report)}\n`);
  }
  return report.verdict === "reject" ? 1 : 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  INTERN_TITLE_RE,
  parseInternshipFields,
  detectRedFlags,
  parseProfilePreferences,
  checkProfileConflicts,
  evaluateInternship,
  parseCliArgs,
  main,
};
