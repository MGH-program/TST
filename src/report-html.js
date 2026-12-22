// Standalone HTML report.
//
// The visual design, markup and chart-rendering script come from
// reference/study-report-final.html via the generated src/report-assets.js.
// This module only (1) injects the real report data, (2) fills the static text
// that the reference hard-codes as sample values, and (3) adds the report
// sections that exist only for some report types (running-timer line, group
// rankings), styled with the reference's own design tokens.
//
// Both dark and light color modes are supported. The report embeds its CSS,
// markup and chart script; Vazirmatn is loaded from Google Fonts when online,
// with local system-font fallbacks when offline.

import { REPORT_CSS, REPORT_BODY, REPORT_SCRIPT_REST } from './report-assets.js';
import { escapeHtml, formatDurationPersian, toPersianDigits } from './util.js';
import { normalizeThemePreferences, buildThemeCss, getThemeMetaColor } from './theme-presets.js';

// Extra palette entries (the reference defines --s1..--s3) and styles for the
// report-specific sections. They only use variables from the reference CSS.
const EXTRA_CSS = [
  ':root{--s4:#c084fc;--s5:#fb7185;--s6:#a3e635;--s7:#22d3ee;--s8:#f97316;--s9:#8b939f}',
  '.active-note{margin-top:12px;padding:10px 13px;border:1px solid rgba(45,212,191,.25);border-radius:11px;background:rgba(45,212,191,.08);color:#8ee8d8;font-size:12px}',
  '.rank-panel{margin-top:14px}',
  '.table-wrap{width:100%;overflow-x:auto;border:1px solid var(--line);border-radius:12px}',
  '.rank-table{width:100%;border-collapse:collapse;font-size:12px}',
  '.rank-table th,.rank-table td{padding:10px;text-align:right;border-bottom:1px solid var(--line)}',
  '.rank-table th{background:var(--panel-soft);color:var(--muted);font-weight:600;white-space:nowrap}',
  '.rank-table td{color:var(--text-soft)}',
  '.rank-table tbody tr:last-child td{border-bottom:0}',
  '.rank-table tbody tr:nth-child(even){background:rgba(255,255,255,.018)}',
  '.subject-rank{margin-top:16px}',
  '.subject-rank h3{margin:0 0 7px;color:var(--cyan);font-size:14px}',
].join('');

const FALLBACK_COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];

// ---------------------------------------------------------------------------
// Static placeholders. These mirror formatDuration / compactDuration of the
// reference script so the markup is already correct before (or without) the
// script running; the script then re-renders the identical values.
// ---------------------------------------------------------------------------

function formatDuration(seconds) {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const rest = safe % 60;
  const parts = [];
  if (hours) parts.push(`${toPersianDigits(hours)} ساعت`);
  if (minutes) parts.push(`${toPersianDigits(minutes)} دقیقه`);
  if (rest || parts.length === 0) parts.push(`${toPersianDigits(rest)} ثانیه`);
  return parts.join(' و ');
}

function compactDuration(seconds, hourScale = false) {
  const safe = Math.max(0, Math.round(seconds));
  if (hourScale) {
    let hours = Math.floor(safe / 3600);
    let mins = Math.round((safe % 3600) / 60);
    if (mins === 60) { hours += 1; mins = 0; }
    if (safe === 0) return toPersianDigits(0);
    if (hours === 0) return `${toPersianDigits(mins)} دقیقه`;
    if (mins === 0) return `${toPersianDigits(hours)} ساعت`;
    return `${toPersianDigits(hours)}:${toPersianDigits(String(mins).padStart(2, '0'))}`;
  }
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  if (minutes === 0) return `${toPersianDigits(rest)} ثانیه`;
  if (rest === 0) return `${toPersianDigits(minutes)} دقیقه`;
  return `${toPersianDigits(minutes)}:${toPersianDigits(String(rest).padStart(2, '0'))}`;
}

const sum = (values) => values.reduce((total, value) => total + value, 0);
const num = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0);

const cleanDays = (days) => (Array.isArray(days) ? days : []).map((d) => ({ label: String(d.label ?? ''), seconds: num(d.seconds) }));
const cleanSubjects = (subjects) => (Array.isArray(subjects) ? subjects : [])
  .map((s, index) => ({
    name: String(s.name ?? ''),
    seconds: num(s.seconds),
    color: typeof s.color === 'string' && /^var\(--s\d\)$/.test(s.color) ? s.color : FALLBACK_COLORS[index % FALLBACK_COLORS.length],
  }))
  .filter((s) => s.seconds > 0);
const cleanDailySubjects = (rows) => (Array.isArray(rows) ? rows : []).map((d) => ({
  label: String(d.label ?? ''),
  values: Array.isArray(d.values) ? d.values.map(num) : [],
}));
const cleanCalendarDays = (days) => (Array.isArray(days) ? days : []).map((day) => ({
  date: /^\d{4}-\d{2}-\d{2}$/.test(String(day.date ?? '')) ? String(day.date) : '',
  label: String(day.label ?? ''),
  seconds: num(day.seconds),
  weekdayIndex: Number.isInteger(Number(day.weekdayIndex)) && Number(day.weekdayIndex) >= 0 && Number(day.weekdayIndex) <= 6
    ? Number(day.weekdayIndex)
    : 0,
})).filter((day) => day.date);

// Make the data safe for the chart script regardless of what callers pass.
function normalizeReportData(data) {
  const daily = cleanDays(data.daily);
  const subjects = cleanSubjects(data.subjects);
  const hourly = Array.isArray(data.hourlySeconds) ? data.hourlySeconds.slice(0, 24).map(num) : [];
  while (hourly.length < 24) hourly.push(0);
  const dailySubjects = cleanDailySubjects(data.dailySubjects);
  const recent = Array.isArray(data.recentSevenDays) ? data.recentSevenDays.map(num) : daily.slice(-7).map((d) => d.seconds);
  const out = {
    title: String(data.title || 'گزارش مطالعه'),
    periodLabel: String(data.periodLabel || ''),
    sessions: Math.round(num(data.sessions)),
    recentSevenDays: recent,
    subjects,
    // Without a per-day breakdown the area chart shows its own empty state.
    dailySubjects: dailySubjects.length === daily.length && subjects.length ? dailySubjects : [],
    hourlySeconds: hourly,
    daily,
    calendarDays: cleanCalendarDays(data.calendarDays),
  };
  // One-day reports: trend and area charts show the 7 days ending on the report day.
  const trendDays = cleanDays(data.trendDays);
  if (trendDays.length) {
    const trendSubjects = cleanSubjects(data.trendSubjects);
    const trendDailySubjects = cleanDailySubjects(data.trendDailySubjects);
    out.trendDays = trendDays;
    out.trendSubjects = trendSubjects;
    out.trendDailySubjects = trendDailySubjects.length === trendDays.length && trendSubjects.length ? trendDailySubjects : [];
  }
  return out;
}

// JSON for an inline <script>: neutralise anything that could end the script
// element or break out of it (subject and member names are user-controlled).
function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function activeNote(activeLine) {
  return activeLine ? `<div class="active-note">${escapeHtml(activeLine)}</div>` : '';
}

function groupRankings(groupData) {
  if (!groupData) return '';
  const people = groupData.people || [];
  const subjectRankings = groupData.subjectRankings || [];
  const peopleRows = people.length
    ? people.map((p, i) => `<tr><td>${toPersianDigits(i + 1)}</td><td>${escapeHtml(p.name)}</td><td>${formatDurationPersian(p.totalSeconds)}</td><td>${toPersianDigits(p.sessionCount)}</td></tr>`).join('')
    : '<tr><td colspan="4">هنوز مطالعه‌ای در این گروه ثبت نشده است.</td></tr>';
  const subjectsHtml = subjectRankings.map((subject) => {
    const rows = subject.people.map((p, i) => `<tr><td>${toPersianDigits(i + 1)}</td><td>${escapeHtml(p.name)}</td><td>${formatDurationPersian(p.seconds)}</td></tr>`).join('');
    return `<div class="subject-rank"><h3>${escapeHtml(subject.name)}</h3><div class="table-wrap"><table class="rank-table"><thead><tr><th>رتبه</th><th>عضو</th><th>زمان مطالعه</th></tr></thead><tbody>${rows || '<tr><td colspan="3">بدون داده</td></tr>'}</tbody></table></div></div>`;
  }).join('');
  return `<section class="panel rank-panel"><div class="section-head"><h2>رتبه‌بندی مجموع مطالعه</h2><span class="section-caption">اعضای گروه</span></div><div class="table-wrap"><table class="rank-table"><thead><tr><th>رتبه</th><th>عضو</th><th>مجموع مطالعه</th><th>جلسات</th></tr></thead><tbody>${peopleRows}</tbody></table></div></section>`
    + `<section class="panel rank-panel"><div class="section-head"><h2>رتبه‌بندی درس‌به‌درس</h2><span class="section-caption">اعضا در هر درس</span></div>${subjectsHtml || '<p class="trend-empty">درسی برای رتبه‌بندی وجود ندارد.</p>'}</section>`;
}

export function buildReportHtml(input = {}) {
  const data = normalizeReportData(input);
  const themePreferences = normalizeThemePreferences(input.themePreferences || input);
  const themeMetaColor = getThemeMetaColor(themePreferences);
  const total = sum(data.daily.map((d) => d.seconds));
  const periodAverage = data.daily.length ? total / data.daily.length : 0;
  const sevenDayAverage = data.recentSevenDays.length ? sum(data.recentSevenDays) / data.recentSevenDays.length : 0;

  const fill = {
    title: escapeHtml(data.title),
    period: escapeHtml(data.periodLabel),
    total: formatDuration(total),
    avg7: formatDuration(sevenDayAverage),
    periodAvg: formatDuration(periodAverage),
    sessions: toPersianDigits(data.sessions),
    donutTotal: compactDuration(total, total >= 3600),
    trendCaption: data.trendDays
      ? `${toPersianDigits(data.trendDays.length)} روز منتهی به این روز`
      : `نمایش همه ${toPersianDigits(data.daily.length)} روز بازه`,
  };
  let body = REPORT_BODY;
  for (const [key, value] of Object.entries(fill)) body = body.replace(`{{${key}}}`, () => value);
  body = body
    .replace('<!--report:after-metrics-->', () => activeNote(input.activeLine))
    .replace('<!--report:after-analysis-->', () => groupRankings(input.groupData));

  return `<!doctype html>
<html lang="fa" dir="rtl" data-theme="${themePreferences.theme}" data-mode="${themePreferences.mode}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="${themePreferences.mode}">
<meta name="theme-color" content="${themeMetaColor}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Vazirmatn:wght@100..900&display=swap" rel="stylesheet">
<title>${fill.title}</title><style>${REPORT_CSS}${EXTRA_CSS}${buildThemeCss(themePreferences)}</style></head>
<body>${body}<script>const reportData=${jsonForScript(data)}${REPORT_SCRIPT_REST}</script></body>
</html>`;
}
