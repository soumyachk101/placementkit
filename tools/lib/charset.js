/**
 * [INPUT]: depends on global Buffer and TextDecoder
 * [OUTPUT]: provides CHARSET_GROUPS, declaredCharset, and decodePage for browser-equivalent HTML byte decoding
 * [POS]: shared charset helper under tools/lib/ imported by tools/posting-guard.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const PRESCAN_BYTES = 1024;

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

module.exports = {
  CHARSET_GROUPS,
  declaredCharset,
  decodePage,
};
