/**
 * [INPUT]: depends on node:fs, node:path, node:zlib
 * [OUTPUT]: provides readXlsx, readXlsxFile, readZipEntries, isXlsxBuffer, decodeXmlEntities, colLettersToIndex, and limit constants
 * [POS]: zero-dependency OOXML (.xlsx) archive reader under tools/lib/ used by tools/salary-import.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const MAX_ENTRIES = 50;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_ROWS = 100_000;
const MAX_COLS = 16_384;
const MAX_EOCD_SEARCH = 22 + 0xffff;
const UTF8_FATAL = new TextDecoder("utf-8", { fatal: true });

const XML_ENTITY_RE = /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/g;
const NAMED_XML_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
const CELL_REF_RE = /^([A-Za-z]+)(\d+)$/;
const DRIVE_PREFIX_RE = /^[A-Za-z]:/;

function isOle2Buffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 8 && buf.subarray(0, 8).equals(OLE2_MAGIC);
}

function isXlsxBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    buf[2] === 0x03 &&
    buf[3] === 0x04
  );
}

function decodeXmlEntities(text) {
  return String(text ?? "").replace(XML_ENTITY_RE, (full, hex, dec, name) => {
    if (hex || dec) {
      const cp = parseInt(hex || dec, hex ? 16 : 10);
      if (!Number.isInteger(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        return "\ufffd";
      }
      return String.fromCodePoint(cp);
    }
    return NAMED_XML_ENTITIES[name] || full;
  });
}

function normalizeEntryName(rawName) {
  if (typeof rawName !== "string" || rawName.length === 0) {
    throw new Error("Invalid .xlsx archive: empty entry name.");
  }
  if (rawName.includes("\0")) {
    throw new Error("Invalid .xlsx archive: entry name contains NUL byte.");
  }
  const slashed = rawName.replace(/\\/g, "/");
  if (slashed.startsWith("/") || DRIVE_PREFIX_RE.test(slashed)) {
    throw new Error(`Invalid .xlsx archive: unsafe absolute entry path '${rawName}'.`);
  }
  const parts = slashed.split("/");
  if (parts.some((p) => p === "..")) {
    throw new Error(`Invalid .xlsx archive: path traversal in entry '${rawName}'.`);
  }
  const isDir = slashed.endsWith("/");
  const normalized = path.posix.normalize(slashed);
  if (normalized === ".." || normalized.startsWith("../") || normalized === ".") {
    throw new Error(`Invalid .xlsx archive: path traversal in entry '${rawName}'.`);
  }
  return isDir && !normalized.endsWith("/") ? `${normalized}/` : normalized;
}

function findEocdOffset(buf) {
  const minPos = Math.max(0, buf.length - MAX_EOCD_SEARCH);
  for (let pos = buf.length - 22; pos >= minPos; pos--) {
    if (buf.readUInt32LE(pos) !== SIG_EOCD) continue;
    const commentLen = buf.readUInt16LE(pos + 20);
    if (pos + 22 + commentLen === buf.length) return pos;
  }
  return -1;
}

function readZipEntries(input, options = {}) {
  const maxEntries = options.maxEntries ?? MAX_ENTRIES;
  const maxEntryBytes = options.maxEntryBytes ?? MAX_ENTRY_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_TOTAL_BYTES;
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);

  if (isOle2Buffer(buf)) {
    throw new Error("Encrypted .xlsx or legacy .xls (OLE2) files are not supported.");
  }
  if (buf.length < 22) {
    throw new Error("Invalid .xlsx archive: file is too small to be a ZIP archive.");
  }

  const eocdPos = findEocdOffset(buf);
  if (eocdPos === -1) {
    throw new Error("Invalid .xlsx archive: missing ZIP end-of-central-directory record.");
  }

  const diskNo = buf.readUInt16LE(eocdPos + 4);
  const cdDisk = buf.readUInt16LE(eocdPos + 6);
  const diskEntries = buf.readUInt16LE(eocdPos + 8);
  const totalEntries = buf.readUInt16LE(eocdPos + 10);
  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);

  if (diskNo !== 0 || cdDisk !== 0 || diskEntries !== totalEntries) {
    throw new Error("Unsupported multi-disk .xlsx ZIP archive.");
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error("Unsupported ZIP64 .xlsx archive.");
  }
  if (totalEntries > maxEntries) {
    throw new Error(`Invalid .xlsx archive: ${totalEntries} entries exceeds limit of ${maxEntries}.`);
  }
  if (cdOffset + cdSize > eocdPos) {
    throw new Error("Invalid .xlsx archive: central directory extends past end of archive.");
  }

  const entries = new Map();
  let cursor = cdOffset;
  let totalBytes = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new Error("Invalid .xlsx archive: truncated central directory entry.");
    }
    if (buf.readUInt32LE(cursor) !== SIG_CENTRAL) {
      throw new Error("Invalid .xlsx archive: bad central directory signature.");
    }

    const cdFlags = buf.readUInt16LE(cursor + 8);
    const cdMethod = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);

    const recordEnd = cursor + 46 + nameLen + extraLen + commentLen;
    if (recordEnd > cdOffset + cdSize) {
      throw new Error("Invalid .xlsx archive: central directory entry exceeds directory bounds.");
    }
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error("Unsupported ZIP64 .xlsx archive entry.");
    }
    if ((cdFlags & 0x0001) !== 0) {
      throw new Error("Encrypted .xlsx archive entries are not supported.");
    }

    const rawName = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    const name = normalizeEntryName(rawName);
    if (entries.has(name)) {
      throw new Error(`Invalid .xlsx archive: duplicate entry '${name}'.`);
    }
    cursor = recordEnd;

    if (localOffset + 30 > cdOffset) {
      throw new Error(`Invalid .xlsx archive: local header out of bounds for '${name}'.`);
    }
    if (buf.readUInt32LE(localOffset) !== SIG_LOCAL) {
      throw new Error(`Invalid .xlsx archive: bad local header signature for '${name}'.`);
    }

    const localFlags = buf.readUInt16LE(localOffset + 6);
    const localMethod = buf.readUInt16LE(localOffset + 8);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    if ((localFlags & 0x0001) !== 0) {
      throw new Error("Encrypted .xlsx archive entries are not supported.");
    }
    if (localMethod !== cdMethod) {
      throw new Error(`Invalid .xlsx archive: compression method mismatch for '${name}'.`);
    }

    const dataOffset = localOffset + 30 + localNameLen + localExtraLen;
    if (dataOffset + compSize > cdOffset) {
      throw new Error(`Invalid .xlsx archive: compressed payload out of bounds for '${name}'.`);
    }
    if (uncompSize > maxEntryBytes) {
      throw new Error(`Invalid .xlsx archive: entry '${name}' exceeds max uncompressed size of ${maxEntryBytes} bytes.`);
    }

    if (name.endsWith("/")) continue;

    const compressed = buf.subarray(dataOffset, dataOffset + compSize);
    let data;
    if (cdMethod === 0) {
      if (compSize !== uncompSize) {
        throw new Error(`Invalid .xlsx archive: stored entry size mismatch for '${name}'.`);
      }
      data = Buffer.from(compressed);
    } else if (cdMethod === 8) {
      try {
        data = zlib.inflateRawSync(compressed, { maxOutputLength: maxEntryBytes });
      } catch (err) {
        if (err && (err.code === "ERR_BUFFER_TOO_LARGE" || /maxOutputLength/i.test(String(err.message)))) {
          throw new Error(`Invalid .xlsx archive: entry '${name}' exceeds max uncompressed size of ${maxEntryBytes} bytes.`);
        }
        throw new Error(`Invalid .xlsx archive: failed to decompress '${name}': ${err.message}`);
      }
      if (uncompSize > 0 && data.length !== uncompSize) {
        throw new Error(`Invalid .xlsx archive: decompressed size mismatch for '${name}'.`);
      }
    } else {
      throw new Error(`Invalid .xlsx archive: unsupported compression method ${cdMethod} for '${name}'.`);
    }

    totalBytes += data.length;
    if (totalBytes > maxTotalBytes) {
      throw new Error(`Invalid .xlsx archive: total uncompressed size exceeds limit of ${maxTotalBytes} bytes.`);
    }
    entries.set(name, data);
  }

  return entries;
}

function decodeUtf8Xml(buf, entryName) {
  try {
    return UTF8_FATAL.decode(buf).replace(/^\uFEFF/, "");
  } catch {
    throw new Error(`Invalid .xlsx archive: '${entryName}' is not valid UTF-8 XML.`);
  }
}

function localTagName(fullName) {
  const idx = fullName.indexOf(":");
  return idx === -1 ? fullName : fullName.slice(idx + 1);
}

function parseXmlAttrs(raw) {
  const attrs = Object.create(null);
  let i = 0;
  const n = raw.length;
  while (i < n) {
    while (i < n && /\s/.test(raw[i])) i++;
    if (i >= n || raw[i] === "/" || raw[i] === ">") break;
    const start = i;
    while (i < n && !/[\s=/>]/.test(raw[i])) i++;
    const name = raw.slice(start, i);
    while (i < n && /\s/.test(raw[i])) i++;
    if (i >= n || raw[i] !== "=") {
      attrs[name] = "";
      continue;
    }
    i++;
    while (i < n && /\s/.test(raw[i])) i++;
    if (i >= n) break;
    const quote = raw[i];
    let val = "";
    if (quote === '"' || quote === "'") {
      i++;
      const end = raw.indexOf(quote, i);
      if (end === -1) {
        val = raw.slice(i);
        i = n;
      } else {
        val = raw.slice(i, end);
        i = end + 1;
      }
    } else {
      const valStart = i;
      while (i < n && !/[\s/>]/.test(raw[i])) i++;
      val = raw.slice(valStart, i);
    }
    attrs[name] = decodeXmlEntities(val);
    attrs[localTagName(name)] = attrs[name];
  }
  return attrs;
}

function findTagEnd(xml, start) {
  let quote = null;
  for (let i = start; i < xml.length; i++) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function iterElements(xml, targetLocalName) {
  const results = [];
  let i = 0;
  let depth = 0;
  let openStart = -1;
  let innerStart = -1;
  let openAttrs = null;

  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) break;
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end === -1 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      i = end === -1 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2);
      i = end === -1 ? xml.length : end + 2;
      continue;
    }
    if (xml.startsWith("<!", lt)) {
      const end = findTagEnd(xml, lt + 2);
      i = end === -1 ? xml.length : end + 1;
      continue;
    }

    const gt = findTagEnd(xml, lt + 1);
    if (gt === -1) break;
    const rawTag = xml.slice(lt + 1, gt);
    i = gt + 1;

    const isClose = rawTag.startsWith("/");
    const isSelfClose = !isClose && rawTag.trimEnd().endsWith("/");
    const body = isClose ? rawTag.slice(1).trim() : rawTag.replace(/\/\s*$/, "").trim();
    const nameMatch = /^([A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?)/.exec(body);
    if (!nameMatch) continue;
    const localName = localTagName(nameMatch[1]);
    if (localName !== targetLocalName) continue;

    if (isSelfClose) {
      if (depth === 0) {
        results.push({ attrs: parseXmlAttrs(body.slice(nameMatch[1].length)), inner: "" });
      }
    } else if (!isClose) {
      if (depth === 0) {
        openStart = lt;
        innerStart = i;
        openAttrs = parseXmlAttrs(body.slice(nameMatch[1].length));
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && openStart !== -1) {
        results.push({ attrs: openAttrs, inner: xml.slice(innerStart, lt) });
        openStart = -1;
      }
    }
  }
  return results;
}

function readTextContent(xml) {
  let out = "";
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) {
      out += decodeXmlEntities(xml.slice(i));
      break;
    }
    if (lt > i) out += decodeXmlEntities(xml.slice(i, lt));
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end === -1) {
        out += xml.slice(lt + 9);
        break;
      }
      out += xml.slice(lt + 9, end);
      i = end + 3;
    } else if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end === -1 ? xml.length : end + 3;
    } else {
      const gt = findTagEnd(xml, lt + 1);
      i = gt === -1 ? xml.length : gt + 1;
    }
  }
  return out;
}

function stripElementByName(xml, targetLocalName) {
  const spans = [];
  let i = 0;
  let depth = 0;
  let start = -1;

  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) break;
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      i = end === -1 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end === -1 ? xml.length : end + 3;
      continue;
    }
    const gt = findTagEnd(xml, lt + 1);
    if (gt === -1) break;
    const rawTag = xml.slice(lt + 1, gt);
    i = gt + 1;
    const isClose = rawTag.startsWith("/");
    const isSelfClose = !isClose && rawTag.trimEnd().endsWith("/");
    const body = isClose ? rawTag.slice(1).trim() : rawTag.replace(/\/\s*$/, "").trim();
    const nameMatch = /^([A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?)/.exec(body);
    if (!nameMatch || localTagName(nameMatch[1]) !== targetLocalName) continue;
    if (isSelfClose) {
      if (depth === 0) spans.push([lt, i]);
    } else if (!isClose) {
      if (depth === 0) start = lt;
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && start !== -1) {
        spans.push([start, i]);
        start = -1;
      }
    }
  }
  if (spans.length === 0) return xml;
  let out = "";
  let pos = 0;
  for (const [s, e] of spans) {
    out += xml.slice(pos, s);
    pos = e;
  }
  return out + xml.slice(pos);
}

function extractRichText(xmlFragment) {
  const withoutPhonetics = stripElementByName(xmlFragment, "rPh");
  const tNodes = iterElements(withoutPhonetics, "t");
  return tNodes.map((node) => readTextContent(node.inner)).join("");
}

function parseSharedStrings(xml) {
  return iterElements(xml, "si").map((si) => extractRichText(si.inner));
}

function resolveTargetPath(target) {
  const slashed = String(target ?? "").replace(/\\/g, "/");
  if (!slashed || slashed.includes("\0") || DRIVE_PREFIX_RE.test(slashed)) {
    throw new Error(`Invalid .xlsx archive: unsafe worksheet target '${target}'.`);
  }
  const combined = slashed.startsWith("/") ? slashed.slice(1) : `xl/${slashed}`;
  const normalized = path.posix.normalize(combined);
  if (normalized === ".." || normalized.startsWith("../") || normalized.startsWith("/")) {
    throw new Error(`Invalid .xlsx archive: worksheet target escapes archive '${target}'.`);
  }
  return normalized;
}

function parseWorkbookSheets(workbookXml, relsXml) {
  const relMap = new Map();
  if (relsXml) {
    for (const rel of iterElements(relsXml, "Relationship")) {
      const id = rel.attrs.Id;
      const target = rel.attrs.Target;
      const mode = (rel.attrs.TargetMode || "").toLowerCase();
      if (!id || !target || mode === "external") continue;
      relMap.set(id, resolveTargetPath(target));
    }
  }

  const sheets = [];
  for (const sheet of iterElements(workbookXml, "sheet")) {
    const name = sheet.attrs.name || `Sheet${sheets.length + 1}`;
    const rid = sheet.attrs["r:id"] || sheet.attrs.id || "";
    const target = rid ? relMap.get(rid) : `xl/worksheets/sheet${sheets.length + 1}.xml`;
    if (target) sheets.push({ name, target });
  }
  return sheets;
}

function colLettersToIndex(letters) {
  let idx = 0;
  const upper = String(letters ?? "").toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    const code = upper.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    idx = idx * 26 + (code - 64);
  }
  return idx - 1;
}

function parseCellValue(cell, sharedStrings) {
  const type = cell.attrs.t || "";
  if (type === "inlineStr") {
    const isNodes = iterElements(cell.inner, "is");
    return isNodes.length > 0 ? extractRichText(isNodes[0].inner) : extractRichText(cell.inner);
  }
  const vNodes = iterElements(cell.inner, "v");
  if (vNodes.length === 0) return "";
  const rawVal = readTextContent(vNodes[0].inner);

  if (type === "s") {
    const trimmed = rawVal.trim();
    if (!trimmed) return "";
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`Invalid .xlsx worksheet: malformed shared string index '${trimmed}'.`);
    }
    const idx = Number(trimmed);
    if (idx < 0 || idx >= sharedStrings.length) {
      throw new Error(`Invalid .xlsx worksheet: shared string index ${idx} out of bounds.`);
    }
    return sharedStrings[idx];
  }
  if (type === "b") {
    const trimmed = rawVal.trim().toLowerCase();
    if (trimmed === "1" || trimmed === "true") return "TRUE";
    if (trimmed === "0" || trimmed === "false") return "FALSE";
    return rawVal;
  }
  if (type === "str" || type === "e" || type === "d") {
    return rawVal;
  }
  return rawVal.trim();
}

function parseWorksheet(xml, sharedStrings, options = {}) {
  const maxRows = options.maxRows ?? MAX_ROWS;
  const maxCols = options.maxCols ?? MAX_COLS;
  const rowsByIndex = new Map();
  let maxRowIdx = -1;
  let nextRowIdx = 0;

  for (const rowNode of iterElements(xml, "row")) {
    let rowIdx = nextRowIdx;
    if (rowNode.attrs.r && /^\d+$/.test(rowNode.attrs.r)) {
      rowIdx = Number(rowNode.attrs.r) - 1;
    }
    if (rowIdx < 0) continue;
    nextRowIdx = rowIdx + 1;

    const cells = new Map();
    let maxColIdx = -1;
    let nextColIdx = 0;
    let hasValue = false;

    for (const cellNode of iterElements(rowNode.inner, "c")) {
      let colIdx = nextColIdx;
      if (cellNode.attrs.r) {
        const refMatch = CELL_REF_RE.exec(cellNode.attrs.r);
        if (refMatch) colIdx = colLettersToIndex(refMatch[1]);
      }
      if (colIdx < 0) continue;
      if (colIdx >= maxCols) {
        throw new Error(`Invalid .xlsx worksheet: column index ${colIdx + 1} exceeds limit of ${maxCols}.`);
      }
      nextColIdx = colIdx + 1;

      const value = parseCellValue(cellNode, sharedStrings);
      if (value === "") continue;
      if (rowIdx >= maxRows) {
        throw new Error(`Invalid .xlsx worksheet: row index ${rowIdx + 1} exceeds limit of ${maxRows}.`);
      }
      cells.set(colIdx, value);
      if (colIdx > maxColIdx) maxColIdx = colIdx;
      hasValue = true;
    }

    if (!hasValue) continue;
    const row = Array.from({ length: maxColIdx + 1 }, (_, i) => cells.get(i) ?? "");
    rowsByIndex.set(rowIdx, row);
    if (rowIdx > maxRowIdx) maxRowIdx = rowIdx;
  }

  if (maxRowIdx < 0) return [];
  const rows = [];
  for (let r = 0; r <= maxRowIdx; r++) {
    rows.push(rowsByIndex.get(r) || []);
  }
  return rows;
}

function readXlsx(input, options = {}) {
  const entries = readZipEntries(input, options);
  const workbookBuf = entries.get("xl/workbook.xml");
  if (!workbookBuf) {
    throw new Error("Invalid .xlsx archive: missing xl/workbook.xml.");
  }
  const workbookXml = decodeUtf8Xml(workbookBuf, "xl/workbook.xml");
  const relsBuf = entries.get("xl/_rels/workbook.xml.rels");
  const relsXml = relsBuf ? decodeUtf8Xml(relsBuf, "xl/_rels/workbook.xml.rels") : "";

  const sharedBuf = entries.get("xl/sharedStrings.xml");
  const sharedStrings = sharedBuf
    ? parseSharedStrings(decodeUtf8Xml(sharedBuf, "xl/sharedStrings.xml"))
    : [];

  const sheetDefs = parseWorkbookSheets(workbookXml, relsXml);
  if (sheetDefs.length === 0) {
    throw new Error("Invalid .xlsx archive: workbook contains no worksheets.");
  }

  const sheets = [];
  for (const def of sheetDefs) {
    const sheetBuf = entries.get(def.target);
    if (!sheetBuf) {
      throw new Error(`Invalid .xlsx archive: missing worksheet '${def.target}' for sheet '${def.name}'.`);
    }
    const sheetXml = decodeUtf8Xml(sheetBuf, def.target);
    sheets.push({
      name: def.name,
      rows: parseWorksheet(sheetXml, sharedStrings, options),
    });
  }
  return { sheets };
}

function readXlsxFile(filePath, options = {}) {
  return readXlsx(fs.readFileSync(filePath), options);
}

module.exports = {
  MAX_ENTRIES,
  MAX_ENTRY_BYTES,
  MAX_TOTAL_BYTES,
  MAX_ROWS,
  MAX_COLS,
  isOle2Buffer,
  isXlsxBuffer,
  decodeXmlEntities,
  colLettersToIndex,
  readZipEntries,
  readXlsx,
  readXlsxFile,
};
