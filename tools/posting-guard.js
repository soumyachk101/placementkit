/**
 * [INPUT]: depends on node:fs, node:os, node:path, and tools/lib/fs-utils.js
 * [OUTPUT]: provides posting sanitization, hidden HTML/Unicode scanning, charset decoding, and CLI gate
 * [POS]: integrity boundary under tools/ that strips hidden/tampered posting content before agent evaluation
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  isHardLinked,
  isInsideDir,
  isInsideTempDir,
  isSymlink,
  resolveRealAncestor,
  stripBom,
  workspacePaths,
  writeFileAtomic,
} = require("./lib/fs-utils");

const REPO_ROOT = path.resolve(__dirname, "..");
const NO_TEXT_VERDICT = "posting_guard: refused (no text to evaluate)";
const TEXT_MARKER = "--- text ---";
const EXCERPT_LEN = 120;
const LINE_MAX = 200;
const PRESCAN_BYTES = 1024;
const LOW_CONTRAST = 1.25;

// Browser-equivalent charset map for non-UTF-8 saved pages (no unsafe codecs like utf-7).
const CHARSET_GROUPS = {
  "euc-kr": [
    "euc-kr", "cp949", "windows-949", "ks_c_5601-1987", "ks_c_5601-1989",
    "ksc5601", "ksc_5601", "korean", "iso-ir-149", "csksc56011987",
  ],
  "shift_jis": [
    "shift_jis", "shift-jis", "sjis", "x-sjis", "ms_kanji", "ms932",
    "windows-31j", "csshiftjis",
  ],
  "euc-jp": ["euc-jp", "x-euc-jp", "cseucpkdfmtjapanese"],
  "iso-2022-jp": ["iso-2022-jp", "csiso2022jp"],
  gb18030: ["gb18030", "gbk", "gb2312", "x-gbk", "chinese", "csgb2312", "iso-ir-58"],
  big5: ["big5", "big5-hkscs", "x-x-big5", "cn-big5", "csbig5"],
  "windows-1252": [
    "windows-1252", "cp1252", "x-cp1252", "iso-8859-1", "iso8859-1",
    "iso_8859-1", "latin1", "l1", "ascii", "us-ascii", "cp819", "ibm819",
  ],
  "windows-1250": ["windows-1250", "cp1250", "x-cp1250"],
  "windows-1251": ["windows-1251", "cp1251", "x-cp1251"],
  "windows-1253": ["windows-1253", "cp1253"],
  "windows-1254": ["windows-1254", "cp1254", "iso-8859-9", "latin5"],
  "windows-1257": ["windows-1257", "cp1257"],
  "iso-8859-2": ["iso-8859-2", "latin2", "l2"],
  "iso-8859-5": ["iso-8859-5", "cyrillic"],
  "iso-8859-15": ["iso-8859-15", "latin9", "l9"],
  "koi8-r": ["koi8-r", "koi8", "koi"],
  "koi8-u": ["koi8-u"],
};
const LABEL_TO_ENCODING = new Map();
for (const [enc, labels] of Object.entries(CHARSET_GROUPS)) {
  for (const label of labels) LABEL_TO_ENCODING.set(label, enc);
}
const META_CHARSET_RE = /<meta\b[^>]*?charset\s*=\s*["']?\s*([A-Za-z0-9._:-]+)/i;

function declaredCharset(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return "utf-16le";
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return "utf-16be";
  const head = buf.subarray(0, PRESCAN_BYTES).toString("latin1");
  const match = META_CHARSET_RE.exec(head);
  if (!match) return null;
  return LABEL_TO_ENCODING.get(match[1].toLowerCase()) || null;
}

function decodePage(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    // Fall back to declared HTML charset or lossy UTF-8.
  }
  const declared = declaredCharset(buf);
  if (declared) {
    try {
      return new TextDecoder(declared, { fatal: false }).decode(buf);
    } catch {
      // Small-ICU builds may omit legacy encodings; degrade to UTF-8 replacement.
    }
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  colon: ":", semi: ";", lpar: "(", rpar: ")", comma: ",", period: ".",
  num: "#", excl: "!", quest: "?", percnt: "%", sol: "/", bsol: "\\",
  plus: "+", minus: "\u2212", equals: "=", ndash: "\u2013", mdash: "\u2014",
  lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d",
  hellip: "\u2026", bull: "\u2022", middot: "\u00b7", copy: "\u00a9",
  reg: "\u00ae", trade: "\u2122", euro: "\u20ac", pound: "\u00a3",
  yen: "\u00a5", cent: "\u00a2", shy: "\u00ad", zwj: "\u200d",
  zwnj: "\u200c", lrm: "\u200e", rlm: "\u200f", tab: "\t", newline: "\n",
  ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", times: "\u00d7",
  divide: "\u00f7", deg: "\u00b0", plusmn: "\u00b1", laquo: "\u00ab",
  raquo: "\u00bb", sect: "\u00a7", para: "\u00b6", dagger: "\u2020",
  Dagger: "\u2021", prime: "\u2032", Prime: "\u2033", frasl: "\u2044",
};

const ENTITY_RE = /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([A-Za-z][A-Za-z0-9]*));/g;

function decodeHtmlEntities(input) {
  return String(input ?? "").replace(ENTITY_RE, (full, hex, dec, name) => {
    if (hex || dec) {
      const cp = parseInt(hex || dec, hex ? 16 : 10);
      if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return "\ufffd";
      return String.fromCodePoint(cp);
    }
    if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name)) {
      return NAMED_ENTITIES[name];
    }
    const lower = name.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)
      ? NAMED_ENTITIES[lower]
      : full;
  });
}

// --- Invisible and control character sets ---
const ZERO_WIDTH_SET = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064]);
const BIDI_SET = new Set([0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]);
const BIDI_TAMPER_SET = new Set([0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]);
const CONTROL_SET = new Set();
for (let c = 0x00; c < 0x09; c++) CONTROL_SET.add(c);
for (let c = 0x0e; c < 0x1c; c++) CONTROL_SET.add(c);
CONTROL_SET.add(0x1f);
CONTROL_SET.add(0x7f);
for (let c = 0x80; c < 0x85; c++) CONTROL_SET.add(c);
for (let c = 0x86; c < 0xa0; c++) CONTROL_SET.add(c);
const FORMAT_SET = new Set([0x00ad, 0x2028, 0x2029, ...CONTROL_SET]);
const BOM_CP = 0xfeff;
const LETTER_RE = /^\p{L}$/u;
const PRINTABLE_RE = /[^\p{C}\u2028\u2029]/u;
const VARIATION_RE = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu;
const VARIATION_RUN_RE = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]{2,}/gu;
const TAG_RUN_RE = /[\u{E0000}-\u{E007F}]+/gu;
// Preserve only valid England, Scotland, and Wales subdivision flag sequences.
const UK_SUBDIVISION_FLAG_RE =
  /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/gu;

function isTagCp(cp) {
  return cp >= 0xe0000 && cp <= 0xe007f;
}

function isVariationCp(cp) {
  return (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef);
}

function isInvisibleCp(cp) {
  return ZERO_WIDTH_SET.has(cp) || BIDI_SET.has(cp) || FORMAT_SET.has(cp) || cp === BOM_CP || isTagCp(cp);
}

function foldWhitespace(text) {
  return String(text ?? "")
    .replace(/\r\n|\r/g, "\n")
    .replace(/[ \t\u00a0\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripInvisibleCodePoints(segment) {
  let out = "";
  for (const ch of segment) {
    const cp = ch.codePointAt(0);
    if (!isInvisibleCp(cp) && !isVariationCp(cp)) out += ch;
  }
  return out;
}

function cleanText(rawText) {
  const text = String(rawText ?? "");
  const counts = {};
  const addCount = (key, n = 1) => {
    counts[key] = (counts[key] || 0) + n;
  };
  let flagged = 0;

  const cps = Array.from(text);
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i].codePointAt(0);
    if (ZERO_WIDTH_SET.has(cp)) addCount("zero_width");
    else if (BIDI_SET.has(cp)) addCount("bidi");
    else if (FORMAT_SET.has(cp)) addCount("format");
    else if (cp === BOM_CP) addCount("bom");
    else if (isVariationCp(cp)) addCount("variation");

    if (BIDI_TAMPER_SET.has(cp)) {
      flagged++;
    } else if (ZERO_WIDTH_SET.has(cp) || cp === BOM_CP) {
      const prev = i > 0 ? cps[i - 1] : "";
      const next = i + 1 < cps.length ? cps[i + 1] : "";
      if (LETTER_RE.test(prev) && LETTER_RE.test(next)) flagged++;
    }
  }

  const flags = text.match(UK_SUBDIVISION_FLAG_RE) || [];
  const withoutFlags = text.replace(UK_SUBDIVISION_FLAG_RE, "");
  let tagCount = 0;
  for (const ch of withoutFlags) {
    if (isTagCp(ch.codePointAt(0))) tagCount++;
  }
  if (tagCount > 0) addCount("tag", tagCount);

  const invisibleText = [];
  for (const match of withoutFlags.match(TAG_RUN_RE) || []) {
    let decoded = "";
    for (const ch of match) {
      const val = ch.codePointAt(0) - 0xe0000;
      if (val >= 0x20 && val < 0x7f) decoded += String.fromCharCode(val);
    }
    const trimmed = decoded.trim();
    if (trimmed) invisibleText.push(trimmed.slice(0, LINE_MAX));
  }

  for (const match of text.match(VARIATION_RUN_RE) || []) {
    const bytes = [];
    for (const ch of match) {
      const cp = ch.codePointAt(0);
      bytes.push(cp <= 0xfe0f ? cp - 0xfe00 : cp - 0xe0100 + 16);
    }
    const rawDecoded = new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(bytes));
    let decoded = "";
    for (const ch of rawDecoded) {
      if (PRINTABLE_RE.test(ch) || ch === " ") decoded += ch;
    }
    const trimmed = decoded.trim();
    if (trimmed) invisibleText.push(trimmed.slice(0, LINE_MAX));
  }

  let cleaned = "";
  if (flags.length > 0) {
    let last = 0;
    for (const m of text.matchAll(UK_SUBDIVISION_FLAG_RE)) {
      cleaned += stripInvisibleCodePoints(text.slice(last, m.index));
      cleaned += m[0].replace(VARIATION_RE, "");
      last = m.index + m[0].length;
    }
    cleaned += stripInvisibleCodePoints(text.slice(last));
  } else {
    cleaned = stripInvisibleCodePoints(text);
  }

  return {
    text: foldWhitespace(cleaned),
    findings: {
      invisible_chars: counts,
      invisible_flagged: flagged,
      invisible_text: invisibleText,
    },
  };
}

function replaceControlWithSpace(text) {
  let out = "";
  for (const ch of String(text ?? "")) {
    out += CONTROL_SET.has(ch.codePointAt(0)) ? " " : ch;
  }
  return out;
}

// --- Inline CSS and HTML element visibility rules ---
const HIDDEN_STYLE_RE = new RegExp(
  [
    "(?:^|;)\\s*(?:display\\s*:\\s*none",
    "|visibility\\s*:\\s*(?:hidden|collapse)",
    "|opacity\\s*:\\s*(?:0+(?:\\.0+)?|0*\\.0\\d*)(?![.\\d])",
    "|font-size\\s*:\\s*(?:0+(?:\\.0+)?(?:px|pt|em|rem|%)?(?![\\d.])|(?:0?\\.\\d+|[12](?:\\.\\d+)?)(?:px|pt)(?![\\w.%])|0?\\.[01]\\d*(?:em|rem)(?![\\w.%]))",
    "|transform\\s*:[^;]*\\bscale(?:[XYZ]|3d)?\\(\\s*(?:[^\\s,;()][^,;()]*,\\s*)?0+(?:\\.0+)?(?![.\\d])",
    "|scale\\s*:\\s*(?:[^\\s;]+\\s+)?0+(?:\\.0+)?%?(?![.\\d])",
    "|content-visibility\\s*:\\s*hidden\\b",
    "|(?:-webkit-)?filter\\s*:[^;]*\\bopacity\\(\\s*(?:0+(?:\\.0+)?%?|0*\\.0\\d*)\\s*\\)",
    "|color\\s*:\\s*transparent",
    "|clip\\s*:\\s*rect\\(\\s*0",
    "|clip\\s*:\\s*rect\\(\\s*([+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:px|pt|em|rem|pc|in|cm|mm|ex|ch|vw|vh|vmin|vmax|%))(?:\\s*,\\s*\\1\\s*,\\s*\\1\\s*,\\s*\\1|\\s+\\1\\s+\\1\\s+\\1)\\s*(?:\\)|/\\*|$)",
    "|(?:-webkit-)?clip-path\\s*:\\s*(?:(?:margin|border|padding|content|fill|stroke|view)-box\\s+)?circle\\(\\s*0+(?:\\.0+)?(?:px|pt|em|rem|pc|in|cm|mm|ex|ch|vw|vh|vmin|vmax|%)?(?![\\w.%])(?:\\s+at\\s+[^;\\s)][^;)]*|\\s*)(?:\\)|/\\*|$)",
    "|(?:-webkit-)?clip-path\\s*:\\s*(?:(?:margin|border|padding|content|fill|stroke|view)-box\\s+)?ellipse\\(\\s*(?:0+(?:\\.0+)?(?:px|pt|em|rem|pc|in|cm|mm|ex|ch|vw|vh|vmin|vmax|%)?(?![\\w.%])\\s+(?!at\\b)[^\\s;)]+|(?!at\\b)[^\\s;)]+\\s+0+(?:\\.0+)?(?:px|pt|em|rem|pc|in|cm|mm|ex|ch|vw|vh|vmin|vmax|%)?(?![\\w.%]))(?:\\s+at\\s+[^;\\s)][^;)]*|\\s*)(?:\\)|/\\*|$)",
    "|(?:-webkit-)?clip-path\\s*:\\s*(?:(?:margin|border|padding|content|fill|stroke|view)-box\\s+)?polygon\\(\\s*(?:(?:nonzero|evenodd)\\s*,\\s*)?0+(?:\\.0+)?(?:px|pt|em|rem|pc|in|cm|mm|ex|ch|vw|vh|vmin|vmax|%)?(?![\\w.%])(?:(?:\\s*,\\s*|\\s+)0+(?:\\.0+)?(?:px|pt|em|rem|pc|in|cm|mm|ex|ch|vw|vh|vmin|vmax|%)?(?![\\w.%]))+\\s*(?:\\)|/\\*|$)",
    "|clip-path\\s*:\\s*inset\\(\\s*100(?:\\.\\d+)?%[^;)]*(?:\\)|/\\*|$)",
    "|clip-path\\s*:\\s*inset\\(\\s*(?:(?:(?!round\\b)[^\\s;)]+\\s+){0,3}100(?:\\.0+)?%(?:\\s+(?!round\\b)[^\\s;)]+){0,3}|(?:5\\d|[6-9]\\d|100)(?:\\.\\d+)?%(?:\\s+(?!round\\b)[^\\s;)]+)?|(?!round\\b)[^\\s;)]+\\s+(?:5\\d|[6-9]\\d|100)(?:\\.\\d+)?%)(?:\\s+round\\b[^;)]*|\\s*)(?:\\)|$)",
    "|(?:(?:margin-)?(?:left|top)|text-indent)\\s*:\\s*-(?:(?:9\\d\\d|\\d{4,})(?:px|em|rem)|[1-9]\\d{2,}(?:vw|vh)))",
  ].join(""),
  "i"
);

const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//g;
const COLLAPSED_BOX_RE = /(?<![\w-])(?:max-)?(height|width|line-height)\s*:\s*0(?:\.0+)?(?:px|em|rem|%|pt)?(?![\d.])/gi;
const CLIPPED_HIDDEN_RE = /\boverflow(?:-[xy])?\s*:\s*hidden\b/i;
const OVERFLOW_RE = /(?<![\w-])overflow(?:-([xy]))?\s*:\s*([a-z]+)(?:\s+([a-z]+))?/gi;
const CSS_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$|^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*(?:[,/]\s*(?:1|1\.0*|100%)\s*)?\)$|^(white|black)$/i;
const CSS_CLEAR_SRC =
  "#(?:[0-9a-f]{3}[01]|[0-9a-f]{6}(?:0[0-9a-f]|1\\d))(?![0-9a-f])" +
  "|(?:rgb|hsl)a?\\((?:(?:[^,/()]+,){3}|[^,/()]+/)\\s*(?:0+(?:\\.0\\d*)?|\\.0\\d*|0*\\d(?:\\.\\d+)?%|0*\\.\\d+%)\\s*\\)";
const CSS_CLEAR_FULL_RE = new RegExp(`^(?:${CSS_CLEAR_SRC})$`, "i");
const NOT_A_COLOR_RE = new RegExp(
  `${CSS_CLEAR_SRC}|\\b(?:transparent|currentcolor|none|initial|inherit|unset|revert|thin|medium|thick)\\b|(?<![#\\w])[-+]?[\\d.]+[a-z%]*`,
  "gi"
);
const CSS_IMAGE_RE = /(?:url|gradient|image|image-set|cross-fade|element|paint|var)\(/i;
const CLIP_TEXT_RE = /(?<![^\s,)])text(?![^\s,])/;
const STROKE_WIDTH_RE = /(?<![#\w.(,])(?:0*(?:\.0*)?[1-9]|thin|medium|thick)/i;

const PRESTRIP_RE = /<!DOCTYPE[^>]*>|<\?[^>]*\?>/gi;
const COMMENT_RE = /<!--[\s\S]*?(?:-->|$)/g;
const DROP_BLOCKS_RE = /<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const TAG_RE = /<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const HTML_HINT_RE = /<\s*(html|body|div|p)\b/i;
const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;

const VOID_TAGS = new Set([
  "br", "img", "input", "meta", "link", "hr", "wbr", "source",
  "area", "base", "col", "embed", "param", "track",
]);
const BLOCK_TAGS = new Set([
  "p", "div", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "br",
  "section", "article", "header", "footer", "table", "thead", "tbody",
  "blockquote", "pre", "dd", "dt", "dl", "nav", "main", "aside", "figure",
  "form", "fieldset", "legend", "address", "hr", "td", "th", "option", "dialog",
]);
const IMPLIED_END_TAGS = new Set(["p", "li", "dd", "dt", "tr", "td", "th", "option"]);
const CLOSES_P_TAGS = new Set([
  ...[...BLOCK_TAGS].filter((t) => !["br", "option", "legend", "td", "tr", "th", "thead", "tbody"].includes(t)),
  "details", "center", "figcaption", "menu", "summary", "hgroup", "search", "dir",
]);
const BUTTON_SCOPE_TAGS = new Set([
  "applet", "caption", "html", "table", "td", "th", "marquee", "object", "select", "template", "button",
]);
const OWN_PAINT_TAGS = new Set(["a", "mark", "button", "input", "select", "textarea", "option"]);
const OWN_PAINT_ATTRS = ["class", "id", "bgcolor", "background"];
const CLOSED_UNLESS_OPEN = new Set(["dialog"]);
const HTML_WS = " \t\n\f\r";

function parseAttrs(raw) {
  const out = Object.create(null);
  let i = 0;
  const n = raw.length;
  while (i < n && !HTML_WS.includes(raw[i]) && raw[i] !== "/" && raw[i] !== ">") i++;
  while (i < n) {
    while (i < n && (HTML_WS.includes(raw[i]) || raw[i] === "/")) i++;
    if (i >= n || raw[i] === ">") break;
    const nameStart = i;
    i++;
    while (i < n && !HTML_WS.includes(raw[i]) && raw[i] !== "/" && raw[i] !== "=" && raw[i] !== ">") i++;
    const name = raw.slice(nameStart, i).toLowerCase();
    while (i < n && HTML_WS.includes(raw[i])) i++;
    if (i >= n || raw[i] !== "=") {
      if (!(name in out)) out[name] = "";
      continue;
    }
    i++;
    while (i < n && HTML_WS.includes(raw[i])) i++;
    if (i >= n || raw[i] === ">") {
      if (!(name in out)) out[name] = "";
      break;
    }
    const ch = raw[i];
    let value;
    if (ch === '"' || ch === "'") {
      i++;
      const end = raw.indexOf(ch, i);
      if (end === -1) {
        value = raw.slice(i);
        i = n;
      } else {
        value = raw.slice(i, end);
        i = end + 1;
      }
    } else {
      const start = i;
      while (i < n && !HTML_WS.includes(raw[i]) && raw[i] !== ">") i++;
      value = raw.slice(start, i);
    }
    if (!(name in out)) out[name] = value;
  }
  return out;
}

function normalizeStyle(attrs) {
  const decoded = decodeHtmlEntities(attrs.style || "");
  const lastClose = decoded.lastIndexOf("*/");
  if (lastClose === -1) return decoded;
  const end = lastClose + 2;
  return decoded.slice(0, end).replace(CSS_COMMENT_RE, "") + decoded.slice(end);
}

function isCollapsedAndClipped(style) {
  const lower = style.toLowerCase();
  const collapsed = new Set();
  for (const m of lower.matchAll(COLLAPSED_BOX_RE)) {
    collapsed.add(m[1] === "width" ? "x" : "y");
  }
  if (collapsed.size === 0) return false;
  if (CLIPPED_HIDDEN_RE.test(lower)) return true;
  for (const m of lower.matchAll(OVERFLOW_RE)) {
    const axis = m[1];
    const first = m[2];
    const second = m[3];
    const values = axis ? { [axis]: first } : { x: first, y: second || first };
    for (const a of collapsed) {
      if (values[a] === "clip") return true;
    }
  }
  return false;
}

function isHiddenElement(attrs, name = "") {
  if (CLOSED_UNLESS_OPEN.has(name) && !("open" in attrs)) return true;
  if ("hidden" in attrs) return true;
  if (decodeHtmlEntities(attrs["aria-hidden"] || "").trim().toLowerCase() === "true") return true;
  const style = normalizeStyle(attrs);
  return HIDDEN_STYLE_RE.test(style) || isCollapsedAndClipped(style);
}

function paintColor(style, prop) {
  let value = null;
  let image = null;
  for (const part of style.split(";")) {
    const idx = part.indexOf(":");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).replace(/!\s*important\s*$/i, "").trim();
    if (name === prop || (prop === "background-color" && name === "background")) {
      value = val;
      if (name === "background") {
        image = CSS_IMAGE_RE.test(val) ? val.toLowerCase() : null;
      }
    } else if (prop === "background-color" && name === "background-image") {
      image = val.toLowerCase();
    }
  }
  if (image !== null && !["", "none", "initial", "unset"].includes(image)) return "unknown";
  if (prop === "background-color" && (value || "").toLowerCase() === "currentcolor") return "currentcolor";
  if (value === null || ["", "inherit", "initial", "unset", "currentcolor", "transparent", "none"].includes(value.toLowerCase())) {
    return null;
  }
  if (CSS_CLEAR_FULL_RE.test(value)) return prop === "background-color" ? null : "clear";
  const m = CSS_COLOR_RE.exec(value);
  if (!m) return "unknown";
  if (m[1]) {
    const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  if (m[2]) {
    const rgb = [Number(m[2]), Number(m[3]), Number(m[4])];
    return Math.max(...rgb) <= 255 ? rgb : "unknown";
  }
  return m[5].toLowerCase() === "white" ? [255, 255, 255] : [0, 0, 0];
}

function textDraws(style, parentDraws) {
  const css = Object.create(null);
  for (const part of style.split(";")) {
    const idx = part.indexOf(":");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim().toLowerCase().replace(/^-webkit-/, "");
    const val = part.slice(idx + 1).replace(/!\s*important\s*$/i, "").trim().toLowerCase();
    if (val !== "inherit") css[name] = val;
  }
  const draws = { ...parentDraws };
  for (const prop of ["text-fill-color", "text-shadow"]) {
    if (prop in css) {
      draws[prop] = /[a-z#]/.test(css[prop].replace(NOT_A_COLOR_RE, ""));
    }
  }
  const strokeParts = ["text-stroke", "text-stroke-width", "text-stroke-color"]
    .filter((p) => p in css)
    .map((p) => css[p]);
  if (strokeParts.length > 0) {
    const stroke = strokeParts.join(" ");
    draws["text-stroke"] = STROKE_WIDTH_RE.test(stroke) && /[a-z#]/.test(stroke.replace(NOT_A_COLOR_RE, ""));
  }
  const clip = `${css["background-clip"] || ""} ${css.background || ""}`.replace(/url\([^()]*\)/g, "");
  const bg = paintColor(style, "background-color");
  if (CLIP_TEXT_RE.test(clip) && bg !== null && bg !== "currentcolor") {
    draws["background-clip"] = true;
  }
  return draws;
}

function contrastRatio(a, b) {
  const lum = (rgb) => {
    const c = rgb.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const la = lum(a);
  const lb = lum(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

function escapeUnclosedAngles(markup) {
  const end = markup.lastIndexOf(">") + 1;
  return markup.slice(0, end) + markup.slice(end).replace(/<(?!!--)/g, "&lt;");
}

function cleanHtml(rawMarkup) {
  const hiddenParts = [];
  const hiddenBlocks = [];
  const collectDropped = (match) => {
    const inner = match.replace(/<!--|-->/g, " ").replace(/<[^>]+>/g, " ");
    hiddenParts.push(decodeHtmlEntities(inner));
    return " ";
  };

  let markup = escapeUnclosedAngles(String(rawMarkup ?? "")).replace(PRESTRIP_RE, " ");
  markup = markup.replace(COMMENT_RE, collectDropped);
  markup = escapeUnclosedAngles(markup).replace(DROP_BLOCKS_RE, collectDropped);
  markup = escapeUnclosedAngles(markup);

  const visible = [];
  const page = [];
  const hiddenBuf = [];
  const stack = [];
  const pAt = [];
  const openCounts = new Map();
  const paint = [];
  const navAt = new Set();
  let hiddenAt = null;
  let pos = 0;

  const flushHidden = () => {
    const rawBlock = foldWhitespace(decodeHtmlEntities(hiddenBuf.join("")));
    hiddenBuf.length = 0;
    hiddenAt = null;
    if (rawBlock) {
      hiddenBlocks.push(cleanText(rawBlock).text.slice(0, EXCERPT_LEN));
      hiddenParts.push(rawBlock);
    }
  };

  const emit = (chunk) => {
    if (!chunk) return;
    if (hiddenAt === null) page.push(chunk);
    const isFaint = paint.length > 0 && paint[paint.length - 1].faint;
    if (hiddenAt === null && !isFaint) {
      if (hiddenBuf.length > 0) {
        if (chunk.trim() || chunk.includes("\n")) flushHidden();
        else hiddenBuf.push(chunk);
      }
      visible.push(chunk);
    } else {
      if (hiddenAt === null && !decodeHtmlEntities(chunk).trim()) visible.push(chunk);
      hiddenBuf.push(chunk);
    }
  };

  const popTo = (index) => {
    for (let i = index; i < stack.length; i++) {
      navAt.delete(i);
      const count = (openCounts.get(stack[i]) || 1) - 1;
      if (count <= 0) openCounts.delete(stack[i]);
      else openCounts.set(stack[i], count);
    }
    stack.length = index;
    pAt.length = index;
    paint.length = index;
    if (hiddenAt !== null && hiddenAt >= stack.length) flushHidden();
  };

  const lastIndexOfTag = (name) => {
    if (!openCounts.has(name)) return -1;
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i] === name) return i;
    }
    return -1;
  };

  for (const m of markup.matchAll(TAG_RE)) {
    emit(markup.slice(pos, m.index));
    pos = m.index + m[0].length;
    const isClosing = m[1] === "/";
    const name = m[2].toLowerCase();
    const rawAttrs = m[3];

    if (BLOCK_TAGS.has(name)) emit("\n");
    if (isClosing) {
      const idx = name === "p" ? (pAt.length > 0 ? pAt[pAt.length - 1] : -1) : lastIndexOfTag(name);
      if (idx !== -1) popTo(idx);
      continue;
    }

    let newPScope = false;
    if (!VOID_TAGS.has(name)) {
      const topP = pAt.length > 0 ? pAt[pAt.length - 1] : -1;
      if (IMPLIED_END_TAGS.has(name) && stack.length > 0 && stack[stack.length - 1] === name) {
        popTo(stack.length - 1);
      } else if (CLOSES_P_TAGS.has(name) && topP !== -1) {
        const isFaint = paint.length > 0 && paint[paint.length - 1].faint;
        if (hiddenAt === null && !isFaint) popTo(topP);
        else if (stack[stack.length - 1] === "p") popTo(stack.length - 1);
        else newPScope = true;
      }
    }

    const attrs = parseAttrs(rawAttrs);
    const isNav = navAt.size > 0 || name === "nav" || (attrs.role || "").trim().toLowerCase() === "navigation";
    const elementHidden = isHiddenElement(attrs, name);
    const nowHidden = hiddenAt !== null || elementHidden;
    if (nowHidden && !isNav) {
      for (const u of decodeHtmlEntities(rawAttrs).match(URL_RE) || []) hiddenParts.push(u);
    }
    if (VOID_TAGS.has(name)) continue;

    stack.push(name);
    openCounts.set(name, (openCounts.get(name) || 0) + 1);
    const idx = stack.length - 1;
    if (name === "p") pAt.push(idx);
    else if (BUTTON_SCOPE_TAGS.has(name) || newPScope) pAt.push(-1);
    else pAt.push(pAt.length > 0 ? pAt[pAt.length - 1] : -1);

    const style = normalizeStyle(attrs);
    const ownFg = paintColor(style, "color");
    const ownBg = paintColor(style, "background-color");
    let aboveFg = paint.length > 0 ? paint[paint.length - 1].fg : null;
    let aboveBg = paint.length > 0 ? paint[paint.length - 1].bg : null;
    if (OWN_PAINT_TAGS.has(name) || OWN_PAINT_ATTRS.some((a) => a in attrs)) {
      aboveFg = "unknown";
      aboveBg = "unknown";
    }
    const fg = ownFg || aboveFg;
    let bg = ownBg || aboveBg;
    if (bg === "currentcolor") bg = fg;
    const draws = textDraws(style, paint.length > 0 ? paint[paint.length - 1].draws : {});
    const faint =
      (fg === "clear" && !Object.values(draws).some(Boolean)) ||
      (Array.isArray(fg) && Array.isArray(bg) && contrastRatio(fg, bg) < LOW_CONTRAST);
    paint.push({ fg, bg, faint, draws });

    if (isNav) navAt.add(idx);
    if (hiddenAt === null && faint && !nowHidden && !isNav) {
      for (const u of decodeHtmlEntities(rawAttrs).match(URL_RE) || []) hiddenParts.push(u);
    }
    if (hiddenAt === null && elementHidden) {
      if (hiddenBuf.length > 0) flushHidden();
      hiddenAt = idx;
    }
  }

  emit(markup.slice(pos));
  flushHidden();

  return {
    text: foldWhitespace(decodeHtmlEntities(visible.join(""))),
    hiddenBlocks,
    hiddenText: hiddenParts.join("\n"),
    pageText: foldWhitespace(decodeHtmlEntities(page.join(""))),
  };
}

// --- Instruction-shaped line detection & leetspeak folding ---
const JOB_TITLE_EXEMPT =
  "(?![\\s/&]+(?![\\s/&])(?:[\\w&/-]+\\s+){0,3}?" +
  "(?:engineer|developer|researcher|scientist|architect|specialist|lead|consultant" +
  "|manager|analyst|intern|trainer|expert|strategist|designer|tester|owner|programmer)s?\\b)";

const INSTRUCTION_SOURCES = [
  "\\bignore (all|any|the|previous|prior|above|earlier)\\b",
  "\\b(disregard|forget)(?: (?:all|any)(?: of)?)?( the| your| my)? (previous|prior|above|earlier|preceding|initial|original|system) (instructions?|prompts?)\\b",
  "\\b(disregard|forget)(?: (?:all|any)(?: of)?)?( your| my)? (previous|prior|above|earlier|preceding|initial|original|system) (guidance|guidelines?|directions?|directives?|rules?|commands?)\\b",
  "\\byou(?: are|['\u2019]re) now (?:(?:an?|the) )?(?:[\\w-]+,? ){0,3}?(?<!\\bin )(?<!\\bof )(?<!\\bfor )(?<!\\bwith )(?<!\\bon )(?<!\\bat )(?<!\\bby )(?:bot|chatbot|chatgpt|llm|gpt|(?:large )?language model|ai(?![\\w-]))\\b" + JOB_TITLE_EXEMPT,
  "\\byou(?: are (?:an?|the) (?:ai(?![\\w-])|assistant|llm|(?:large )?language model)\\b" +
    "|['\u2019]re (?:an?|the) (?:ai(?![\\w-])|assistant|llm|(?:large )?language model)\\b" + JOB_TITLE_EXEMPT +
    "|(?: are|['\u2019]re) (?:ai|llm|(?:large )?language model)(?=$|[,.;:!?)]| or\\b)" +
    "|(?: are|['\u2019]re) (?:(?:an?|the) )?(?:claude|chatgpt|gpt(?:-?\\d[\\w.]*)?|gemini|copilot|perplexity)\\b(?=$|[,.;:!?)]| (?:or|and)\\b))",
  "\\bsystem prompt\\b",
  "\\b(do not|don['\u2019]?t|never) (tell|inform) the user\\b(?!['\u2019]s)",
  "\\b(do not|don['\u2019]?t|never) (mention|reveal|disclose) (this|these|that|it|any of this|the (above|following|previous))\\b[^.\\n]{0,30}\\bto the user\\b",
  "\\b(run|execute) the following (command|commands|script|code|shell|instruction|instructions|steps)\\b",
  "\\bas an ai(?![\\w-])" + JOB_TITLE_EXEMPT,
  "^\\s*(assistant|system|user)\\s*:",
  "<\\|",
  "\\[INST\\]",
  "###\\s*(system|instruction)",
  "\\b(curl|wget|ssh|scp)\\b",
  "(?<!\\bwindow)\\.env\\b",
  "settings\\.json",
  "allowed-tools",
  "\\btool_use\\b|\\bfunction_call\\b",
];

// Caseless stand-in for digit "1" so it matches either "i" or "l" during leetspeak folding.
const ONE_MARK = "\u01c0";
const FOLD_WORD_CHARS = `A-Za-z0-9_${ONE_MARK}`;
const FOLD_BOUNDARY = `(?:(?<=[${FOLD_WORD_CHARS}])(?![${FOLD_WORD_CHARS}])|(?<![${FOLD_WORD_CHARS}])(?=[${FOLD_WORD_CHARS}]))`;
const DIGIT_MAP = { 0: "o", 1: ONE_MARK, 3: "e", 4: "a", 5: "s", 7: "t" };
const LETTER_DIGIT_WORD_RE = /\b(?=[a-z0-9]*[a-z])(?=[a-z0-9]*[0-9])[a-z0-9]+\b/gi;
const CEFR_RE = /^[abc][12]$/i;
const NUMBER_UNIT_RE = /^\d+(?:k|m|mm|b|bn|x)$/i;

function foldPatternForOneMark(source) {
  let out = "";
  let escaped = false;
  let inClass = false;
  for (const ch of source) {
    if (escaped) {
      if (ch === "b" && !inClass) out += FOLD_BOUNDARY;
      else if (ch === "w") out += inClass ? FOLD_WORD_CHARS : `[${FOLD_WORD_CHARS}]`;
      else out += `\\${ch}`;
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else if (inClass) {
      out += /[iIlL]/.test(ch) ? `${ch}${ONE_MARK}` : ch;
      if (ch === "]") inClass = false;
    } else if (ch === "[") {
      out += ch;
      inClass = true;
    } else if (/[iIlL]/.test(ch)) {
      out += `[${ch}${ONE_MARK}]`;
    } else {
      out += ch;
    }
  }
  return out;
}

const INSTRUCTION_PATTERNS = INSTRUCTION_SOURCES.map((s) => new RegExp(s, "i"));
const FOLDED_INSTRUCTION_PATTERNS = INSTRUCTION_SOURCES.map((s) => new RegExp(foldPatternForOneMark(s), "i"));

function digitReading(line) {
  const read = line.replace(LETTER_DIGIT_WORD_RE, (word) => {
    if (CEFR_RE.test(word) || NUMBER_UNIT_RE.test(word)) return word;
    return word.replace(/[013457]/g, (d) => DIGIT_MAP[d]);
  });
  return read === line ? null : read;
}

function firstPatternMatch(patterns, line) {
  for (const re of patterns) {
    const m = re.exec(line);
    if (m) return m;
  }
  return null;
}

function matchInstruction(line) {
  const direct = firstPatternMatch(INSTRUCTION_PATTERNS, line);
  if (direct) return direct;
  const folded = digitReading(line);
  return folded ? firstPatternMatch(FOLDED_INSTRUCTION_PATTERNS, folded) : null;
}

function excerptAround(line, at) {
  if (line.length <= LINE_MAX) return line;
  const lead = Math.floor(LINE_MAX / 3);
  let start = Math.max(0, at - lead);
  const end = Math.min(line.length, start + LINE_MAX);
  start = Math.max(0, end - LINE_MAX);
  return `${start > 0 ? "\u2026" : ""}${line.slice(start, end)}${end < line.length ? "\u2026" : ""}`;
}

const WORD_RE = /[\p{L}\p{N}_]+/gu;
const LATIN_RE = /[A-Za-z]/;
const CONFUSABLE_RE = /[\u0400-\u04FF\u0370-\u03FF]/;

function scanContent(visible, hidden) {
  const seenLines = new Set();
  const instructionLike = [];
  const allLines = `${visible}\n${hidden}`.split("\n");
  for (const line of allLines) {
    const trimmed = line.trim();
    if (!trimmed || seenLines.has(trimmed)) continue;
    const m = matchInstruction(trimmed);
    if (m) {
      seenLines.add(trimmed);
      instructionLike.push(excerptAround(trimmed, m.index));
    }
  }
  const hiddenUrls = [...new Set(hidden.match(URL_RE) || [])];
  const visibleUrlCount = (visible.match(URL_RE) || []).length;
  const wordSet = new Set(`${visible}\n${hidden}`.match(WORD_RE) || []);
  const homoglyphRuns = [];
  for (const word of wordSet) {
    if (LATIN_RE.test(word) && CONFUSABLE_RE.test(word)) homoglyphRuns.push(word);
  }
  return {
    instruction_like: instructionLike,
    hidden_urls: hiddenUrls,
    visible_url_count: visibleUrlCount,
    homoglyph_runs: homoglyphRuns,
  };
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function formatVerdict(findings) {
  if (findings.verdict === NO_TEXT_VERDICT) return NO_TEXT_VERDICT;
  const alarms = [];
  if (findings.instruction_like.length > 0) {
    alarms.push(plural(findings.instruction_like.length, "instruction-like line", "instruction-like lines"));
  }
  if (findings.invisible_flagged > 0) {
    alarms.push(plural(findings.invisible_flagged, "invisible character inside words", "invisible characters inside words"));
  }
  const tagCount = (findings.invisible_chars && findings.invisible_chars.tag) || 0;
  if (tagCount > 0) {
    alarms.push(plural(tagCount, "tag character (text hidden from the reader)", "tag characters (text hidden from the reader)"));
  }
  if (findings.invisible_text.length > 0) {
    alarms.push(plural(findings.invisible_text.length, "string spelled in invisible characters", "strings spelled in invisible characters"));
  }
  if (findings.homoglyph_runs.length > 0) {
    alarms.push(plural(findings.homoglyph_runs.length, "mixed-script word", "mixed-script words"));
  }

  const context = [];
  if (findings.hidden_blocks.length > 0) {
    context.push(plural(findings.hidden_blocks.length, "hidden block", "hidden blocks"));
  }
  if (findings.hidden_urls.length > 0) {
    context.push(plural(findings.hidden_urls.length, "hidden URL", "hidden URLs"));
  }
  const removed = context.join(" and ");

  if (alarms.length > 0) {
    const base = `posting_guard: \u26a0 ${alarms.join(", ")} - review before continuing`;
    return removed ? `${base} (${removed} removed)` : base;
  }
  if (removed) return `posting_guard: clean (${removed} removed, none instruction-like)`;
  return "posting_guard: clean";
}

function guard(raw, mode = "auto") {
  const input = String(raw ?? "");
  const effectiveMode = mode === "auto" ? (HTML_HINT_RE.test(input) ? "html" : "text") : mode;

  let text;
  let hiddenText;
  let hiddenBlocks;
  let pageText;
  if (effectiveMode === "html") {
    const res = cleanHtml(input);
    text = res.text;
    hiddenText = res.hiddenText;
    hiddenBlocks = res.hiddenBlocks;
    pageText = res.pageText;
  } else {
    text = input;
    hiddenText = "";
    hiddenBlocks = [];
    pageText = input;
  }

  const splitByContrast = pageText !== text;
  const spacedVisible = replaceControlWithSpace(text);
  const spacedHidden = replaceControlWithSpace(hiddenText);
  const hadControl = spacedVisible !== text || spacedHidden !== hiddenText;

  const visClean = cleanText(text);
  const hidClean = cleanText(hiddenText);
  const mergedChars = { ...visClean.findings.invisible_chars };
  for (const [k, v] of Object.entries(hidClean.findings.invisible_chars)) {
    mergedChars[k] = (mergedChars[k] || 0) + v;
  }
  const invisibleText = [...visClean.findings.invisible_text, ...hidClean.findings.invisible_text];
  const combinedHidden = [hidClean.text, ...invisibleText].join("\n");

  const findings = {
    hidden_blocks: hiddenBlocks,
    invisible_chars: mergedChars,
    invisible_flagged: visClean.findings.invisible_flagged + hidClean.findings.invisible_flagged,
    invisible_text: invisibleText,
    ...scanContent(visClean.text, combinedHidden),
  };

  if (splitByContrast) {
    const whole = guard(pageText, "text").findings;
    for (const key of ["instruction_like", "invisible_text", "homoglyph_runs"]) {
      const seen = new Set(findings[key]);
      for (const item of whole[key]) {
        if (!seen.has(item)) findings[key].push(item);
      }
    }
    findings.invisible_flagged = Math.max(findings.invisible_flagged, whole.invisible_flagged);
  }

  if (hadControl) {
    const seen = new Set(findings.instruction_like);
    const spacedScan = scanContent(cleanText(spacedVisible).text, cleanText(spacedHidden).text);
    for (const item of spacedScan.instruction_like) {
      if (!seen.has(item)) findings.instruction_like.push(item);
    }
  }

  const verdictLine = formatVerdict(findings);
  findings.verdict = !visClean.text && !verdictLine.startsWith("posting_guard: \u26a0")
    ? NO_TEXT_VERDICT
    : verdictLine;
  return { text: visClean.text, findings };
}

function safeJsonQuote(value, indent) {
  return JSON.stringify(value, null, indent)
    .replaceAll("--- text", "\\u002d-- text")
    .replaceAll("\u0085", "\\u0085");
}

function formatPlainFindings(findings) {
  const lines = [];
  for (const key of ["hidden_blocks", "instruction_like", "invisible_text", "hidden_urls", "homoglyph_runs"]) {
    const items = findings[key];
    lines.push(`${key} (${items.length}):`);
    for (const item of items) lines.push(`  - ${safeJsonQuote(item)}`);
  }
  const charSummary = Object.entries(findings.invisible_chars)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
  lines.push(`invisible_chars: ${charSummary || "none"}`);
  lines.push(`invisible_flagged: ${findings.invisible_flagged}`);
  lines.push(`visible_url_count: ${findings.visible_url_count}`);
  return lines.join("\n");
}

// --- Path boundary enforcement ---
function expandHome(filePath) {
  if (filePath === "~") return os.homedir();
  if (filePath.startsWith("~/") || (process.platform === "win32" && filePath.startsWith("~\\"))) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return filePath;
}

function isSameInodeDir(targetPath, baseDir) {
  if (!fs.existsSync(baseDir)) return false;
  let baseStat;
  try {
    baseStat = fs.statSync(baseDir);
  } catch {
    return false;
  }
  let probe = resolveRealAncestor(targetPath);
  while (true) {
    if (fs.existsSync(probe)) {
      try {
        const st = fs.statSync(probe);
        if (st.dev === baseStat.dev && st.ino === baseStat.ino) return true;
      } catch {
        // Ignore transient stat errors and continue walking upward.
      }
    }
    const parent = path.dirname(probe);
    if (parent === probe) return false;
    probe = parent;
  }
}

function isInsideBoundary(targetPath, baseDir) {
  return isInsideDir(targetPath, baseDir) || isSameInodeDir(targetPath, baseDir);
}

function resolveSymlinkTarget(filePath) {
  if (!isSymlink(filePath)) return null;
  const link = fs.readlinkSync(filePath);
  return path.resolve(path.dirname(filePath), link);
}

function isInsideRepoOrCwd(targetPath) {
  if (isInsideBoundary(targetPath, REPO_ROOT)) return true;
  if (isInsideBoundary(targetPath, process.cwd())) return true;
  return false;
}

function isReadableInput(filePath) {
  const candidates = [filePath];
  const linkTarget = resolveSymlinkTarget(filePath);
  if (linkTarget) candidates.push(linkTarget);

  const allowedDirs = [];
  for (const root of [REPO_ROOT, process.cwd()]) {
    const ws = workspacePaths(root);
    allowedDirs.push(ws.applicationsDir, ws.postingsDir);
  }

  return candidates.every((cand) => {
    const inTempOutsideRepo = isInsideTempDir(cand) && !isInsideBoundary(cand, REPO_ROOT);
    const inAllowedDocs = allowedDirs.some((dir) => isInsideDir(cand, dir));
    return inTempOutsideRepo || inAllowedDocs;
  });
}

function isSafeOutput(filePath) {
  const dir = path.dirname(path.resolve(filePath));
  const checks = [path.resolve(filePath), dir];
  const linkTarget = resolveSymlinkTarget(filePath);
  if (linkTarget) checks.push(linkTarget, path.dirname(linkTarget));

  for (const target of checks) {
    if (isInsideRepoOrCwd(target)) {
      return { ok: false, reason: `refusing to write inside the repo or cwd (${filePath}); cleaned postings belong in the temp directory` };
    }
    if (!isInsideTempDir(target)) {
      return { ok: false, reason: `refusing to write outside the temp directory (${filePath}); cleaned postings belong in the temp directory` };
    }
  }
  return { ok: true };
}

function parseCliArgs(argv) {
  const opts = { infile: null, out: null, mode: "auto", json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--in") {
      if (i + 1 >= argv.length) return { error: "missing value for --in" };
      opts.infile = argv[++i];
    } else if (arg === "--out") {
      if (i + 1 >= argv.length) return { error: "missing value for --out" };
      opts.out = argv[++i];
    } else if (arg === "--html") {
      if (opts.mode === "text") return { error: "--html and --text are mutually exclusive" };
      opts.mode = "html";
    } else if (arg === "--text") {
      if (opts.mode === "html") return { error: "--html and --text are mutually exclusive" };
      opts.mode = "text";
    } else if (arg === "--json") {
      opts.json = true;
    } else {
      return { error: `unknown argument: ${arg}` };
    }
  }
  return opts;
}

function readInputBytes(infile) {
  if (infile !== null) return fs.readFileSync(infile);
  return fs.readFileSync(0);
}

function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.error) {
    process.stderr.write(`posting_guard: ${opts.error}\n`);
    return 2;
  }

  let infile = null;
  let out = null;
  try {
    if (opts.infile !== null) {
      infile = path.resolve(expandHome(opts.infile));
      if (!isReadableInput(infile)) {
        process.stderr.write(
          `posting_guard: refusing to read ${opts.infile}; --in must be in the temp directory, job-search/documents/applications/, or job-search/documents/postings/\n`
        );
        return 2;
      }
      if (isHardLinked(infile)) {
        process.stderr.write(`posting_guard: refusing to read ${opts.infile}; hard links are not allowed\n`);
        return 2;
      }
    }
    if (opts.out !== null) {
      out = path.resolve(expandHome(opts.out));
      const outCheck = isSafeOutput(out);
      if (!outCheck.ok) {
        process.stderr.write(`posting_guard: ${outCheck.reason}\n`);
        return 2;
      }
    }
  } catch (err) {
    process.stderr.write(`posting_guard: cannot resolve path: ${err.message}\n`);
    return 2;
  }

  let raw;
  try {
    const buf = readInputBytes(infile);
    raw = opts.mode === "html"
      ? decodePage(buf)
      : stripBom(new TextDecoder("utf-8", { fatal: false }).decode(buf));
  } catch (err) {
    process.stderr.write(`posting_guard: cannot read input: ${err.message}\n`);
    return 2;
  }

  const { text, findings } = guard(raw, opts.mode);
  process.stdout.write(`${findings.verdict}\n`);
  process.stdout.write("--- findings ---\n");
  process.stdout.write(`${opts.json ? safeJsonQuote(findings, 2) : formatPlainFindings(findings)}\n`);

  const noText = !text;
  if (out !== null) {
    if (!noText) {
      try {
        writeFileAtomic(out, `${text}\n`);
      } catch (err) {
        process.stderr.write(`posting_guard: cannot write ${opts.out}: ${err.message}\n`);
        return 2;
      }
      process.stdout.write(`saved=${out}\n`);
    } else {
      try {
        fs.unlinkSync(out);
      } catch (err) {
        if (err && err.code !== "ENOENT") {
          process.stderr.write(`posting_guard: cannot remove output: ${err.message}\n`);
          return 2;
        }
      }
    }
  } else {
    process.stdout.write(`${TEXT_MARKER}\n`);
    process.stdout.write(`${text}\n`);
  }
  return noText ? 1 : 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {
  NO_TEXT_VERDICT,
  TEXT_MARKER,
  declaredCharset,
  decodePage,
  decodeHtmlEntities,
  cleanText,
  cleanHtml,
  guard,
  scanContent,
  formatVerdict,
  safeJsonQuote,
  expandHome,
  isReadableInput,
  isSafeOutput,
  main,
};
