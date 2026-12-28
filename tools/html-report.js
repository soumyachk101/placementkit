#!/usr/bin/env node
/**
 * [INPUT]: depends on node:fs, node:os, node:path, ./lib/fs-utils (isSymlink, resolveRealAncestor, workspacePaths, writeFileAtomic), ./report-data
 * [OUTPUT]: exports escapeHtml, safeSourceCell, overTimeSvg, isSafeHtmlOutputPath, render, main
 * [POS]: offline single-file HTML dashboard renderer reading pre-aggregated figures from report-data.js
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  isSymlink,
  resolveRealAncestor,
  workspacePaths,
  writeFileAtomic,
} = require("./lib/fs-utils");
const { STAGES, STATUS_ORDER, load, when } = require("./report-data");

const BLANK = "<span class='muted' aria-label='empty'>—</span>";
const STATUS_KEY = {
  Drafted: "drafted",
  Active: "active",
  Interview: "interview",
  Offer: "offer",
  Hired: "hired",
  "Rejected/Closed": "rejected",
};
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatShortDate(iso) {
  const parts = String(iso).split("-").map(Number);
  if (parts.length !== 3) return String(iso);
  return `${String(parts[2]).padStart(2, "0")} ${MONTHS_SHORT[parts[1] - 1]} ${parts[0]}`;
}

function formatBucketLabel(iso, unit) {
  const parts = String(iso).split("-").map(Number);
  if (unit === "year") return String(parts[0]);
  if (unit === "month") return `${MONTHS_SHORT[parts[1] - 1]} ${parts[0]}`;
  return `${String(parts[2]).padStart(2, "0")} ${MONTHS_SHORT[parts[1] - 1]}`;
}

function bucketTitle(iso, unit) {
  if (unit === "week") return `Week of ${formatShortDate(iso)}`;
  return formatBucketLabel(iso, unit);
}

function isoSortKey(row, today) {
  const parsed = when(row.date, today);
  return parsed ? parsed.iso : "";
}

function unknownList(data) {
  return [...data.unknown]
    .map((s) => s || "(empty)")
    .sort()
    .join(", ");
}

function hiddenTable(caption, pairs) {
  const body = pairs
    .map(([label, value]) => `<tr><th scope='row'>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join("");
  return `<table class='sr-only'><caption>${escapeHtml(caption)}</caption>${body}</table>`;
}

function horizontalBars(pairs, total = null, colorVar = "--accent") {
  const maxVal = Math.max(1, ...pairs.map(([, val]) => val));
  const summary = pairs.map(([label, val]) => `${label} ${val}`).join(", ");
  const rows = pairs
    .map(([label, val]) => {
      const pct = total ? ` · ${Math.round((val / total) * 100)}%` : "";
      const width = ((val / maxVal) * 100).toFixed(1);
      return (
        `<div class='hb-row'><span class='lbl'>${escapeHtml(label)}</span>` +
        `<span class='hb-track'><span class='hb-fill' style='width:${width}%;background:var(${colorVar})'></span></span>` +
        `<span class='val'>${val}${pct}</span></div>`
      );
    })
    .join("");
  return `<div class='hbars' role='img' aria-label='${escapeHtml(summary)}'>${rows}</div>`;
}

function overTimeSvg(timelineData) {
  const { unit, buckets } = timelineData;
  if (!buckets || buckets.length === 0) {
    return { svg: "<p class='empty'>No dated applications yet.</p>", pairs: [] };
  }
  const maxVal = Math.max(1, ...buckets.map((b) => b.count));
  const width = 520;
  const height = 180;
  const base = 150;
  const left = 28;
  const col = (width - left) / buckets.length;
  const barWidth = Math.min(col * 0.62, 34);
  const step = Math.ceil(buckets.length / 7);
  const aria = buckets.map((b) => `${bucketTitle(b.iso, unit)} ${b.count}`).join(", ");
  const parts = [
    `<svg class='chart' viewBox='0 0 ${width} ${height}' role='img' aria-label='${escapeHtml(`Applications per ${unit}: ${aria}`)}'>`,
  ];

  const ticks = maxVal < 2 ? [0, maxVal] : [0, Math.floor(maxVal / 2), maxVal];
  for (const val of ticks) {
    const y = base - ((base - 12) * val) / maxVal;
    parts.push(
      `<line x1='${left}' x2='${width}' y1='${y.toFixed(1)}' y2='${y.toFixed(1)}' class='grid'/>` +
        `<text x='${left - 6}' y='${(y + 4).toFixed(1)}' class='tick' text-anchor='end'>${val}</text>`
    );
  }

  const pairs = [];
  buckets.forEach((bucket, idx) => {
    const title = bucketTitle(bucket.iso, unit);
    pairs.push([title, bucket.count]);
    const x = left + idx * col + (col - barWidth) / 2;
    const barHeight = ((base - 12) * bucket.count) / maxVal;
    parts.push(
      `<rect x='${x.toFixed(1)}' y='${(base - barHeight).toFixed(1)}' width='${barWidth.toFixed(1)}' height='${barHeight.toFixed(1)}' rx='3' style='fill:var(--st-active)'><title>${escapeHtml(title)}: ${bucket.count}</title></rect>`
    );
    if (bucket.count > 0) {
      parts.push(
        `<text x='${(x + barWidth / 2).toFixed(1)}' y='${(base - barHeight - 5).toFixed(1)}' class='val' text-anchor='middle'>${bucket.count}</text>`
      );
    }
    if (idx % step === 0) {
      parts.push(
        `<text x='${(x + barWidth / 2).toFixed(1)}' y='${base + 18}' class='tick' text-anchor='middle'>${escapeHtml(formatBucketLabel(bucket.iso, unit))}</text>`
      );
    }
  });
  parts.push("</svg>");
  return { svg: parts.join(""), pairs };
}

function statusMixHtml(counts) {
  const sum = Object.values(counts).reduce((acc, v) => acc + v, 0);
  const total = sum || 1;
  const segs = [];
  const legend = [];
  const ariaParts = [];

  for (const status of STATUS_ORDER) {
    const val = counts[status] || 0;
    if (val === 0) continue;
    const pct = (val / total) * 100;
    const key = STATUS_KEY[status];
    segs.push(
      `<span class='seg' style='width:${pct.toFixed(2)}%;background:var(--st-${key})' title='${escapeHtml(status)}: ${val}'></span>`
    );
    legend.push(
      `<li><span class='sw' style='background:var(--st-${key})'></span>${escapeHtml(status)}` +
        `<span class='num'>${val}</span><span class='muted num'>${Math.round(pct)}%</span></li>`
    );
    ariaParts.push(`${val} ${status}`);
  }
  const label = `Status mix: ${ariaParts.join(", ")}`;
  return (
    `<div class='stack' role='img' aria-label='${escapeHtml(label)}'>${segs.join("")}</div>` +
    `<ul class='legend'>${legend.join("")}</ul>`
  );
}

function safeSourceCell(source) {
  const src = String(source ?? "").trim();
  if (/^https?:\/\//i.test(src)) {
    return `<a href='${escapeHtml(src)}' rel='noopener noreferrer' target='_blank'>Open</a>`;
  }
  return src ? escapeHtml(src.slice(0, 24)) : BLANK;
}

function render(data) {
  const { rows, sent, counts } = data;
  const todayInfo = when(data.today, data.today);
  const todayMs = todayInfo ? todayInfo.ms : Date.now();
  const funnelPairs = data.funnel.map((item) => [item.label, item.count]);

  const kpis = [
    ["Sent", sent.length, ""],
    ["Active", counts.Active || 0, "active"],
    ["Interview", counts.Interview || 0, "interview"],
    ["Offer", counts.Offer || 0, "offer"],
    ["Hired", counts.Hired || 0, "hired"],
    ["Closed", counts["Rejected/Closed"] || 0, "rejected"],
    ["Drafted", counts.Drafted || 0, "drafted"],
    ["Past CV screen", data.progressRate, ""],
    ["Rejection rate", data.rejectionRate, ""],
  ]
    .map(
      ([label, val, key]) =>
        `<div class='kpi'><span class='kpi-label'>` +
        (key ? `<span class='sw' style='background:var(--st-${key})'></span>` : "") +
        `${escapeHtml(label)}</span><span class='kpi-value num'>${escapeHtml(val)}</span></div>`
    )
    .join("");

  const { svg: timeSvg, pairs: timePairs } = overTimeSvg(data.timeline);
  const undatedCount = sent.filter((r) => !when(r.date, data.today)).length;
  const unitNote =
    data.timeline.unit +
    (undatedCount > 0 ? ` · ${undatedCount} without a usable date, left out` : "");

  const closedRows = rows.filter((r) => r._bucket === "Rejected/Closed");
  const stopPairs = STAGES.slice(0, -1).map((stage, idx) => [
    stage,
    closedRows.filter((r) => r._stage === idx).length,
  ]);

  const sectorPairs =
    data.sector.length > 8
      ? [
          ...data.sector.slice(0, 8),
          [
            `Other (${data.sector.length - 8} sectors)`,
            data.sector.slice(8).reduce((acc, [, v]) => acc + v, 0),
          ],
        ]
      : data.sector;

  const waitingItems = rows
    .filter((r) => r._bucket === "Active")
    .map((r) => ({ row: r, parsed: when(r.date, data.today) }))
    .filter((item) => item.parsed !== null)
    .sort((a, b) => a.parsed.ms - b.parsed.ms)
    .slice(0, 8)
    .map(({ row, parsed }) => ({
      row,
      wait:
        parsed.precision === "day"
          ? String(Math.max(0, Math.round((todayMs - parsed.ms) / DAY_MS)))
          : `since ${String(row.date).trim()}`,
    }));

  let waitRowsHtml = waitingItems
    .map(
      ({ row, wait }) =>
        `<tr><td>${escapeHtml(row.company)}</td><td>${escapeHtml(row.role)}</td>` +
        `<td class='num right'>${escapeHtml(wait)}</td></tr>`
    )
    .join("");
  const undatedActive = rows.filter(
    (r) => r._bucket === "Active" && !when(r.date, data.today)
  ).length;
  if (undatedActive > 0) {
    waitRowsHtml +=
      `<tr><td colspan='3' class='empty'>${undatedActive} active application` +
      `${undatedActive > 1 ? "s have" : " has"} no usable date, so the wait cannot be counted.</td></tr>`;
  }
  if (!waitRowsHtml) {
    waitRowsHtml = "<tr><td colspan='3' class='empty'>Nothing is waiting on a reply.</td></tr>";
  }

  const sortedRows = [...rows].sort((a, b) => {
    const da = isoSortKey(a, data.today);
    const db = isoSortKey(b, data.today);
    if (da !== db) return db < da ? -1 : 1;
    const ca = String(a.company ?? "").toLowerCase();
    const cb = String(b.company ?? "").toLowerCase();
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  });
  const showDeadline = rows.some((r) => String(r.deadline ?? "").trim() !== "");

  const tableRowsHtml = sortedRows
    .map((r) => {
      const notes = String(r.notes ?? "").trim();
      const shortNotes = notes.length > 90 ? `${notes.slice(0, 90)}…` : notes;
      const fit = String(r.fit_rating ?? "").trim();
      const fitKey = /^\d+$/.test(fit) ? fit.padStart(3, "0") : "";
      const dl = String(r.deadline ?? "").trim();
      const sector = String(r.sector ?? "").trim();
      const channel = String(r.channel ?? "").trim();
      const badgeKey = STATUS_KEY[r._bucket];
      const cells = [
        `<td class='num' data-v='${escapeHtml(isoSortKey(r, data.today))}'>${escapeHtml(r.date) || BLANK}</td>`,
        showDeadline ? `<td class='num' data-v='${escapeHtml(dl)}'>${escapeHtml(dl) || BLANK}</td>` : "",
        `<td data-v='${escapeHtml(String(r.company ?? "").toLowerCase())}'><strong>${escapeHtml(r.company)}</strong></td>`,
        `<td data-v='${escapeHtml(String(r.role ?? "").toLowerCase())}'>${escapeHtml(r.role)}</td>`,
        `<td data-v='${escapeHtml(sector.toLowerCase())}'>${escapeHtml(sector) || BLANK}</td>`,
        `<td data-v='${escapeHtml(channel.toLowerCase())}'>${escapeHtml(channel) || BLANK}</td>`,
        `<td data-v='${escapeHtml(r._bucket)}'><span class='badge b-${badgeKey}'>${escapeHtml(r._bucket)}</span></td>`,
        `<td class='num right' data-v='${escapeHtml(fitKey)}'>${escapeHtml(fit) || BLANK}</td>`,
        `<td class='notes' title='${escapeHtml(notes)}'>${escapeHtml(shortNotes) || BLANK}</td>`,
        `<td>${safeSourceCell(r.source)}</td>`,
      ];
      const searchText = `${r.company} ${r.role} ${sector}`.toLowerCase();
      return (
        `<tr data-status='${escapeHtml(r._bucket)}' data-sector='${escapeHtml(sector)}' ` +
        `data-text='${escapeHtml(searchText)}'>${cells.join("")}</tr>`
      );
    })
    .join("");

  const cols = [
    ["Date", true, ""],
    ...(showDeadline ? [["Deadline", true, ""]] : []),
    ["Company", true, ""],
    ["Role", true, ""],
    ["Sector", true, ""],
    ["Channel", true, ""],
    ["Status", true, ""],
    ["Fit", true, "right"],
    ["Notes", false, ""],
    ["Source", false, ""],
  ];
  const theadHtml = cols
    .map(([label, sortable, cls], idx) => {
      const classAttr = cls ? ` class='${cls}'` : "";
      const sortAttr = idx === 0 ? " aria-sort='descending'" : "";
      const inner = sortable ? `<button class='sort' data-col='${idx}'>${label}</button>` : label;
      return `<th scope='col'${classAttr}${sortAttr}>${inner}</th>`;
    })
    .join("");

  const sectors = [...new Set(rows.map((r) => String(r.sector ?? "").trim()).filter(Boolean))].sort();
  const sectorOpts = sectors.map((s) => `<option>${escapeHtml(s)}</option>`).join("");
  const statusOpts = STATUS_ORDER.map((s) => `<option>${escapeHtml(s)}</option>`).join("");
  const unknownNote =
    `<p class='muted small'>Rejection rate: rejected and no_response &divide; rows with a final outcome ` +
    `(rejected, no_response, offer_declined, withdrawn, hired).` +
    (data.unknown.size > 0
      ? ` Unrecognised status values (${escapeHtml(unknownList(data))}) are counted under Closed but left out of the rate.`
      : "") +
    `</p>`;

  return buildDocument({
    todayFormatted: escapeHtml(formatShortDate(data.today)),
    iso: escapeHtml(data.today),
    kpis,
    unknownNote,
    interviews: data.funnel[1].count,
    sentCount: sent.length,
    funnelHtml: horizontalBars(funnelPairs, data.funnel[0].count || null, "--st-active"),
    funnelTable: hiddenTable("Application funnel", funnelPairs),
    mixHtml: statusMixHtml(counts),
    timeUnit: escapeHtml(unitNote),
    timeSvg,
    timeTable: hiddenTable("Applications over time", timePairs),
    closedCount: closedRows.length,
    stoppedHtml: horizontalBars(stopPairs, closedRows.length || null, "--st-rejected"),
    stoppedTable: hiddenTable("Where closed applications stopped", stopPairs),
    sectorHtml: horizontalBars(sectorPairs, sent.length || null),
    sectorTable: hiddenTable("Sent by sector", sectorPairs),
    channelHtml: horizontalBars(data.channel, sent.length || null),
    channelTable: hiddenTable("Sent by channel", data.channel),
    waitRowsHtml,
    statusOpts,
    sectorOpts,
    total: rows.length,
    theadHtml,
    tableRowsHtml,
  });
}

function buildDocument(v) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Job search dashboard</title>
<link rel="icon" href="data:,">
<style>
:root {
  --font-sans: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  --font-mono: ui-monospace, 'SF Mono', SFMono-Regular, 'Cascadia Mono', 'Segoe UI Mono', Menlo, Consolas, 'Roboto Mono', monospace;
  --fs-xs: 12px; --fs-sm: 14px; --fs-md: 16px; --fs-lg: 20px; --fs-xl: 28px;
  --sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px; --sp-5: 24px; --sp-6: 32px;
  --r-sm: 6px; --r-md: 10px;
  --bg: #F6F7F9; --surface: #FFFFFF; --surface-2: #F1F3F6; --border: #E2E6EC;
  --text: #16202E; --text-muted: #5B6676; --accent: #3E63DD;
  --st-drafted: #7C8594; --st-active: #3E63DD; --st-interview: #C97A1E; --st-offer: #8E4EC6;
  --st-hired: #2A9461; --st-rejected: #DC3E42;
  --tx-drafted: #60646C; --tx-active: #3A5BC7; --tx-interview: #9A5600; --tx-offer: #8145B5;
  --tx-hired: #1E7A4E; --tx-rejected: #C22D32;
  --shadow: 0 1px 2px rgba(22, 32, 46, .06);
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #0F1217; --surface: #161A21; --surface-2: #1C212A; --border: #2A313C;
    --text: #E6E9EE; --text-muted: #98A2B3; --accent: #7B93FF;
    --st-drafted: #8B95A5; --st-active: #7B93FF; --st-interview: #F0A04B; --st-offer: #B184E8;
    --st-hired: #3DD68C; --st-rejected: #FF6369;
    --tx-drafted: #B0B4BA; --tx-active: #9EB1FF; --tx-interview: #FFCA16; --tx-offer: #D19DFF;
    --tx-hired: #3DD68C; --tx-rejected: #FF9592;
    --shadow: 0 1px 2px rgba(0, 0, 0, .4);
    color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --bg: #0F1217; --surface: #161A21; --surface-2: #1C212A; --border: #2A313C;
  --text: #E6E9EE; --text-muted: #98A2B3; --accent: #7B93FF;
  --st-drafted: #8B95A5; --st-active: #7B93FF; --st-interview: #F0A04B; --st-offer: #B184E8;
  --st-hired: #3DD68C; --st-rejected: #FF6369;
  --tx-drafted: #B0B4BA; --tx-active: #9EB1FF; --tx-interview: #FFCA16; --tx-offer: #D19DFF;
  --tx-hired: #3DD68C; --tx-rejected: #FF9592;
  --shadow: 0 1px 2px rgba(0, 0, 0, .4);
  color-scheme: dark;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; scroll-padding-top: 72px; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--font-sans); font-size: var(--fs-sm); line-height: 1.5; -webkit-font-smoothing: antialiased; }
.num, .kpi-value, table td.num, .val, .tick, .lbl { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
a { color: var(--accent); text-underline-offset: 2px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: var(--r-sm); }
.muted { color: var(--text-muted); }
.small { font-size: var(--fs-xs); }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
header { position: sticky; top: 0; z-index: 10; background: var(--surface); border-bottom: 1px solid var(--border); box-shadow: var(--shadow); }
.bar { max-width: 1240px; margin: 0 auto; padding: var(--sp-3) var(--sp-5); display: flex; align-items: center; gap: var(--sp-5); flex-wrap: wrap; }
.brand { display: flex; flex-direction: column; margin-right: auto; }
.brand h1 { margin: 0; font-size: var(--fs-lg); font-weight: 600; line-height: 1.2; }
.brand span { font-size: var(--fs-xs); color: var(--text-muted); font-family: var(--font-mono); }
nav { display: flex; gap: var(--sp-1); }
nav a { font: inherit; font-size: var(--fs-sm); color: var(--text-muted); text-decoration: none; padding: var(--sp-1) var(--sp-3); border-radius: var(--r-sm); }
nav a:hover { color: var(--text); background: var(--surface-2); }
.theme { position: relative; display: inline-flex; align-items: center; justify-content: space-between; width: 60px; height: 30px; padding: 0 7px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface-2); color: var(--text-muted); cursor: pointer; }
.theme svg { position: relative; z-index: 1; width: 16px; height: 16px; transition: color .2s; }
.theme::before { content: ""; position: absolute; top: 2px; left: 2px; width: 24px; height: 24px; border-radius: 50%; background: var(--surface); box-shadow: 0 1px 2px rgba(0,0,0,.2); transition: transform .2s; }
.theme .sun { color: var(--st-interview); }
.theme[aria-checked="true"]::before { transform: translateX(30px); }
.theme[aria-checked="true"] .sun { color: var(--text-muted); }
.theme[aria-checked="true"] .moon { color: var(--accent); }
@media (prefers-reduced-motion: reduce) { .theme::before, .theme svg { transition: none; } }
main { max-width: 1240px; margin: 0 auto; padding: var(--sp-5); display: grid; gap: var(--sp-5); }
section { display: grid; gap: var(--sp-4); }
h2 { margin: 0; font-size: var(--fs-md); font-weight: 600; }
h3 { margin: 0; font-size: var(--fs-sm); font-weight: 600; }
.panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); padding: var(--sp-5); min-width: 0; }
.panel-head { display: flex; justify-content: space-between; align-items: baseline; gap: var(--sp-3); margin-bottom: var(--sp-4); }
.panel-head p { margin: 0; color: var(--text-muted); font-size: var(--fs-xs); }
.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-4); }
.kpis { display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); }
.kpi { padding: var(--sp-4) var(--sp-5); display: flex; flex-direction: column; gap: var(--sp-2); border-left: 1px solid var(--border); }
.kpi:first-child { border-left: 0; }
.kpi-label { font-size: var(--fs-xs); color: var(--text-muted); display: flex; align-items: center; gap: var(--sp-2); }
.kpi-value { font-size: var(--fs-xl); font-weight: 600; line-height: 1.1; }
.sw { width: 8px; height: 8px; border-radius: 2px; display: inline-block; flex: none; }
.chart { width: 100%; height: auto; display: block; overflow: visible; }
.chart .val { font-size: 12px; fill: var(--text-muted); }
.chart .tick { font-size: 11px; fill: var(--text-muted); }
.chart .grid { stroke: var(--border); stroke-width: 1; }
.hbars { display: grid; grid-template-columns: max-content minmax(0, 1fr) max-content; gap: var(--sp-3) var(--sp-4); align-items: center; }
.hb-row { display: contents; }
.hbars .lbl { font-size: 13px; color: var(--text); }
.hbars .val { font-size: 12px; color: var(--text-muted); text-align: right; min-width: 72px; }
.hb-track { display: block; height: 16px; border-radius: 4px; background: var(--surface-2); overflow: hidden; }
.hb-fill { display: block; height: 100%; border-radius: 4px; }
.stack { display: flex; height: 16px; border-radius: 4px; overflow: hidden; gap: 2px; background: var(--surface-2); }
.seg { display: block; height: 100%; min-width: 3px; }
.legend { list-style: none; padding: 0; margin: var(--sp-4) 0 0; display: grid; gap: var(--sp-2); }
.legend li { display: grid; grid-template-columns: 8px 1fr auto 48px; align-items: center; gap: var(--sp-3); padding: var(--sp-1) 0; border-bottom: 1px solid var(--border); }
.legend li:last-child { border-bottom: 0; }
.legend .num { text-align: right; }
table.data { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
table.data th, table.data td { text-align: left; padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--border); vertical-align: top; }
table.data thead th { position: sticky; top: 0; background: var(--surface); z-index: 1; font-size: var(--fs-xs); font-weight: 600; color: var(--text-muted); white-space: nowrap; }
table.data tbody tr:hover { background: var(--surface-2); }
table.data .right { text-align: right; }
table.data td.num { white-space: nowrap; }
td.notes { color: var(--text-muted); max-width: 360px; }
.sort { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; display: inline-flex; gap: var(--sp-1); align-items: center; }
.sort::after { content: '↕'; opacity: .4; font-size: 11px; }
th[aria-sort="ascending"] .sort::after { content: '↑'; opacity: 1; }
th[aria-sort="descending"] .sort::after { content: '↓'; opacity: 1; }
.table-wrap { overflow: auto; max-height: 70vh; border: 1px solid var(--border); border-radius: var(--r-sm); }
.badge { display: inline-block; padding: 1px var(--sp-2); border-radius: 999px; font-size: var(--fs-xs); font-weight: 600; white-space: nowrap; border: 1px solid currentColor; }
.b-drafted { color: var(--tx-drafted); background: color-mix(in srgb, var(--st-drafted) 12%, transparent); }
.b-active { color: var(--tx-active); background: color-mix(in srgb, var(--st-active) 12%, transparent); }
.b-interview { color: var(--tx-interview); background: color-mix(in srgb, var(--st-interview) 12%, transparent); }
.b-offer { color: var(--tx-offer); background: color-mix(in srgb, var(--st-offer) 12%, transparent); }
.b-hired { color: var(--tx-hired); background: color-mix(in srgb, var(--st-hired) 12%, transparent); }
.b-rejected { color: var(--tx-rejected); background: color-mix(in srgb, var(--st-rejected) 12%, transparent); }
.filters { display: flex; gap: var(--sp-3); flex-wrap: wrap; align-items: center; margin-bottom: var(--sp-4); }
.filters label { display: flex; flex-direction: column; gap: var(--sp-1); font-size: var(--fs-xs); color: var(--text-muted); }
.filters select, .filters input { font: inherit; font-size: var(--fs-sm); color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-sm); padding: var(--sp-2) var(--sp-3); min-width: 180px; }
.filters input { min-width: 240px; }
.count { margin-left: auto; font-size: var(--fs-xs); color: var(--text-muted); align-self: flex-end; }
.empty { color: var(--text-muted); }
footer { max-width: 1240px; margin: 0 auto; padding: 0 var(--sp-5) var(--sp-6); color: var(--text-muted); font-size: var(--fs-xs); }
@media (max-width: 1100px) { .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); } .kpi:nth-child(3n+1) { border-left: 0; } .kpi:nth-child(n+4) { border-top: 1px solid var(--border); } }
@media (max-width: 900px) { .grid-2 { grid-template-columns: 1fr; } .bar { padding: var(--sp-3) var(--sp-4); } main { padding: var(--sp-4); } }
@media (max-width: 560px) {
  .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kpi { border-left: 0; border-top: 1px solid var(--border); } .kpi:nth-child(-n+2) { border-top: 0; }
  .kpi:nth-child(even) { border-left: 1px solid var(--border); }
  .panel { padding: var(--sp-4); } nav { order: 3; width: 100%; }
  .filters select, .filters input { min-width: 0; width: 100%; } .filters label { flex: 1 1 100%; }
}
</style>
</head>
<body>
<header>
  <div class="bar">
    <div class="brand"><h1>Job search</h1><span>Updated ${v.todayFormatted}</span></div>
    <nav aria-label="Sections"><a href="#overview">Overview</a><a href="#pipeline">Pipeline</a><a href="#applications">Applications</a></nav>
    <button class="theme" id="theme" type="button" role="switch" aria-checked="false" aria-label="Dark theme">
      <svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
      <svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
    </button>
  </div>
</header>
<main>
  <section id="overview" aria-labelledby="h-overview">
    <h2 id="h-overview" class="sr-only">Overview</h2>
    <div class="kpis">${v.kpis}</div>
    ${v.unknownNote}
  </section>
  <section id="pipeline" aria-labelledby="h-pipeline">
    <h2 id="h-pipeline">Pipeline</h2>
    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h3>Funnel</h3><p>${v.interviews} of ${v.sentCount} sent reached an interview stage</p></div>
        ${v.funnelHtml}${v.funnelTable}
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Status mix</h3><p>All rows, including drafts</p></div>
        ${v.mixHtml}
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Applications over time</h3><p>Sent, per ${v.timeUnit}</p></div>
        ${v.timeSvg}${v.timeTable}
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Where closed applications stopped</h3><p>${v.closedCount} closed</p></div>
        ${v.stoppedHtml}${v.stoppedTable}
      </div>
      <div class="panel">
        <div class="panel-head"><h3>By sector</h3><p>Sent, top 8</p></div>
        ${v.sectorHtml}${v.sectorTable}
      </div>
      <div class="panel">
        <div class="panel-head"><h3>By channel</h3><p>Sent</p></div>
        ${v.channelHtml}${v.channelTable}
      </div>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Waiting longest for a reply</h3><p>Follow-up candidates</p></div>
      <div class="table-wrap" style="max-height:none">
        <table class="data"><thead><tr><th scope="col">Company</th><th scope="col">Role</th><th scope="col" class="right">Days waiting</th></tr></thead>
        <tbody>${v.waitRowsHtml}</tbody></table>
      </div>
    </div>
  </section>
  <section id="applications" aria-labelledby="h-apps">
    <div class="panel">
      <div class="panel-head"><h2 id="h-apps">Applications</h2><p>Newest first</p></div>
      <div class="filters">
        <label>Status<select id="f-status"><option value="">All statuses</option>${v.statusOpts}</select></label>
        <label>Sector<select id="f-sector"><option value="">All sectors</option>${v.sectorOpts}</select></label>
        <label>Search<input id="f-q" type="search" placeholder="Company, role or sector"></label>
        <span class="count" id="count" aria-live="polite">${v.total} of ${v.total}</span>
      </div>
      <div class="table-wrap">
        <table class="data" id="apps">
          <thead><tr>${v.theadHtml}</tr></thead>
          <tbody>${v.tableRowsHtml}</tbody>
        </table>
      </div>
    </div>
  </section>
</main>
<footer>Generated by placementkit from job-search/applications.csv on ${v.iso}.</footer>
<script>
(function () {
  var root = document.documentElement, btn = document.getElementById('theme');
  function isDark() {
    var t = root.getAttribute('data-theme');
    return t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  try { var saved = localStorage.getItem('dash-theme'); if (saved) root.setAttribute('data-theme', saved); } catch (e) {}
  btn.setAttribute('aria-checked', String(isDark()));
  btn.addEventListener('click', function () {
    var next = isDark() ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    btn.setAttribute('aria-checked', String(next === 'dark'));
    try { localStorage.setItem('dash-theme', next); } catch (e) {}
  });
  var tbody = document.querySelector('#apps tbody'), rows = Array.prototype.slice.call(tbody.rows);
  var fs = document.getElementById('f-status'), fc = document.getElementById('f-sector'), fq = document.getElementById('f-q');
  var count = document.getElementById('count');
  function filter() {
    var q = fq.value.trim().toLowerCase(), shown = 0;
    rows.forEach(function (r) {
      var ok = (!fs.value || r.dataset.status === fs.value) && (!fc.value || r.dataset.sector === fc.value)
        && (!q || r.dataset.text.indexOf(q) !== -1);
      r.hidden = !ok; if (ok) shown++;
    });
    count.textContent = shown + ' of ' + rows.length;
  }
  [fs, fc, fq].forEach(function (el) { el.addEventListener('input', filter); });
  document.querySelectorAll('#apps .sort').forEach(function (b) {
    b.addEventListener('click', function () {
      var th = b.parentElement, col = +b.dataset.col;
      var dir = th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
      document.querySelectorAll('#apps th').forEach(function (h) { h.removeAttribute('aria-sort'); });
      th.setAttribute('aria-sort', dir);
      rows.sort(function (a, c) {
        var x = a.cells[col].dataset.v || '', y = c.cells[col].dataset.v || '';
        return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'ascending' ? 1 : -1);
      });
      rows.forEach(function (r) { tbody.appendChild(r); });
    });
  });
})();
</script>
</body>
</html>
`;
}

function expandHome(inputPath) {
  if (inputPath === "~") return os.homedir();
  if (inputPath.startsWith("~/") || inputPath.startsWith("~\\")) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

const MAX_SYMLINK_DEPTH = 20;

function isSafeHtmlOutputPath(outPath) {
  const expanded = expandHome(String(outPath ?? ""));
  if (!expanded.toLowerCase().endsWith(".html")) return false;

  let current = path.resolve(expanded);
  const seen = new Set();

  for (let depth = 0; depth <= MAX_SYMLINK_DEPTH; depth++) {
    const realParent = resolveRealAncestor(path.dirname(current));
    const canonical = path.join(realParent, path.basename(current));
    if (seen.has(canonical)) return false;
    seen.add(canonical);

    if (!isSymlink(canonical)) {
      return resolveRealAncestor(canonical).toLowerCase().endsWith(".html");
    }
    if (depth === MAX_SYMLINK_DEPTH) return false;

    let rawTarget;
    try {
      rawTarget = fs.readlinkSync(canonical);
    } catch {
      return false;
    }
    current = path.resolve(realParent, rawTarget);
  }
  return false;
}

function parseArgs(argv) {
  const opts = { root: ".", out: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--root" || arg === "--out") {
      if (i + 1 >= argv.length) throw new Error(`${arg} requires a value`);
      opts[arg.slice(2)] = argv[++i];
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    return 1;
  }
  if (opts.help) {
    process.stdout.write(
      "Usage: node tools/html-report.js [--root <dir>] [--out <file.html>]\n"
    );
    return 0;
  }

  const outPath = opts.out
    ? expandHome(opts.out)
    : path.join(workspacePaths(opts.root).reportsDir, "application-dashboard.html");
  if (!isSafeHtmlOutputPath(outPath)) {
    process.stderr.write(
      "Error: --out must end in .html (and not be a symlink resolving to another file type)\n"
    );
    return 2;
  }

  let data;
  try {
    data = load(opts.root);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    return 1;
  }

  const html = render(data);
  writeFileAtomic(outPath, html);
  const c = data.counts;
  process.stdout.write(
    `wrote ${outPath}: sent ${data.sent.length}, drafted ${c.Drafted || 0}, active ${c.Active || 0}, ` +
      `interview ${c.Interview || 0}, offer ${c.Offer || 0}, hired ${c.Hired || 0}, ` +
      `closed ${c["Rejected/Closed"] || 0}, past CV screen ${data.progressRate}, ` +
      `rejection rate ${data.rejectionRate}` +
      (data.unknown.size > 0 ? `; unrecognised status values: ${unknownList(data)}` : "") +
      "\n"
  );
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  escapeHtml,
  safeSourceCell,
  overTimeSvg,
  isSafeHtmlOutputPath,
  render,
  main,
};
