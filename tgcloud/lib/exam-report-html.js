// HTML report generator for a user's exam series. Reports are created on
// demand and sent as Telegram documents; no files or chart data are persisted
// in D1. Theme tokens are shared with study reports.

import { normalizeThemePreferences, buildThemeCss, getThemeMetaColor } from './theme-presets.js';

const CHART_COLORS = [
  'var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)',
  'var(--s7)', 'var(--s8)', 'var(--s9)', 'var(--cyan)', 'var(--green)', 'var(--accent)',
];

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function persianDigits(value) {
  return String(value).replace(/\d/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);
}

function numberText(value, maximumFractionDigits = 1) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('fa-IR', { maximumFractionDigits }).format(Number(value));
}

function dateParts(value) {
  const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(String(value));
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function compareDates(a, b) {
  const left = dateParts(a);
  const right = dateParts(b);
  if (left && right) {
    return left.year - right.year || left.month - right.month || left.day - right.day;
  }
  return String(a).localeCompare(String(b));
}

function fullDate(value) {
  return persianDigits(String(value ?? '').replaceAll('-', '/'));
}

function shortDate(value) {
  const parts = dateParts(value);
  if (!parts) return fullDate(value);
  return persianDigits(`${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}`);
}

function uniqueById(rows, idKey, nameKey) {
  const found = new Map();
  for (const row of rows) {
    if (row[idKey] === null || row[idKey] === undefined) continue;
    const key = String(row[idKey]);
    if (!found.has(key)) found.set(key, { id: row[idKey], name: row[nameKey] || 'درس بدون نام' });
  }
  return [...found.values()];
}

function renderTable(headers, rows, options = {}) {
  const { dateColumn = false, valueClass = 'value-cell', missingAware = false } = options;
  const head = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('');
  const body = rows.length
    ? rows.map((row) => `<tr>${row.map((cell, index) => {
      const missing = missingAware && (cell === null || cell === undefined || cell === '—');
      const classes = [];
      if (index === 0 && dateColumn) classes.push('date-cell');
      else if (missing) classes.push('missing');
      else if (index > 0) classes.push(valueClass);
      return `<td${classes.length ? ` class="${classes.join(' ')}"` : ''}>${missing ? '—' : escapeHtml(cell)}</td>`;
    }).join('')}</tr>`).join('')
    : `<tr><td colspan="${headers.length}" class="empty-cell">داده‌ای برای نمایش ثبت نشده است.</td></tr>`;
  return `<div class="table-wrap"><table class="rank-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function renderLegend(series) {
  if (!series.length) return '';
  return `<div class="legend-row chart-legend">${series.map((item) =>
    `<span class="legend-item"><span class="legend-dot" style="background:${item.color}"></span>${escapeHtml(item.name)}</span>`,
  ).join('')}</div>`;
}

function renderChart(id, title, series, options = {}) {
  if (!series.length || !series.some((item) => item.values.some((value) => value !== null))) {
    return `<div class="chart-empty">هنوز داده‌ای برای رسم نمودار ثبت نشده است.</div>`;
  }
  const label = escapeHtml(title);
  return `<div class="chart-block">
    <div class="chart-scroll"><svg aria-label="${label}" class="line-chart" id="${id}" role="img" viewBox="0 0 420 250" xmlns="http://www.w3.org/2000/svg"></svg></div>
    ${renderLegend(series)}
    ${options.hint ? `<p class="chart-hint">${escapeHtml(options.hint)}</p>` : ''}
  </div>`;
}

function safeJson(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

/**
 * Build the complete, standalone HTML report for one exam series.
 *
 * @param {{
 *   seriesName: string,
 *   exams?: Array<{id: number|string, exam_date: string}>,
 *   scoreReport?: {totals?: Array<{exam_date: string, total_score: number|null}>, subjects?: Array<{subject_id: number|string, subject_name: string, exam_date: string, score: number|null}>},
 *   percentageRows?: Array<{exam_id: number|string, exam_date: string, subject_id: number|string|null, subject_name: string|null, percentage: number|null}>,
 *   generatedAt?: Date
 * }} input
 */
export function buildExamReportHtml(input = {}) {
  const themePreferences = normalizeThemePreferences(input.themePreferences || input);
  const themeMetaColor = getThemeMetaColor(themePreferences);
  const seriesName = String(input.seriesName || 'سری آزمون');
  const exams = [...(input.exams || [])].sort((a, b) => compareDates(a.exam_date, b.exam_date));
  const scoreReport = input.scoreReport || {};
  const totalRows = [...(scoreReport.totals || [])].sort((a, b) => compareDates(a.exam_date, b.exam_date));
  const subjectScoreRows = scoreReport.subjects || [];
  const percentageRows = input.percentageRows || [];
  const dates = exams.length
    ? exams.map((exam) => String(exam.exam_date))
    : [...new Set(totalRows.map((row) => String(row.exam_date)))].sort(compareDates);
  const totalByDate = new Map(totalRows.map((row) => [String(row.exam_date), row.total_score === null ? null : Number(row.total_score)]));
  const totalValues = dates.map((date) => totalByDate.has(date) ? totalByDate.get(date) : null);
  const recordedTotals = totalValues.filter((value) => value !== null && Number.isFinite(value));
  const lastTotal = [...totalValues].reverse().find((value) => value !== null && Number.isFinite(value));
  const averageTotal = recordedTotals.length
    ? recordedTotals.reduce((sum, value) => sum + value, 0) / recordedTotals.length
    : null;

  const scoreSubjects = uniqueById(
    subjectScoreRows.filter((row) => row.score !== null && row.score !== undefined),
    'subject_id',
    'subject_name',
  );
  const scoreValuesBySubject = new Map();
  for (const row of subjectScoreRows) {
    const subjectId = String(row.subject_id);
    if (!scoreValuesBySubject.has(subjectId)) scoreValuesBySubject.set(subjectId, new Map());
    scoreValuesBySubject.get(subjectId).set(String(row.exam_date), row.score === null ? null : Number(row.score));
  }
  const scoreSeries = scoreSubjects.map((subject, index) => {
    const valuesByDate = scoreValuesBySubject.get(String(subject.id)) || new Map();
    return {
      name: subject.name,
      color: CHART_COLORS[index % CHART_COLORS.length],
      values: dates.map((date) => valuesByDate.has(date) ? valuesByDate.get(date) : null),
    };
  }).filter((item) => item.values.some((value) => value !== null));

  const percentSubjects = uniqueById(
    percentageRows.filter((row) => row.percentage !== null && row.percentage !== undefined),
    'subject_id',
    'subject_name',
  );
  const percentageValuesBySubject = new Map();
  const percentageValuesByDateSubject = new Map();
  for (const row of percentageRows) {
    if (row.subject_id === null || row.subject_id === undefined) continue;
    const subjectId = String(row.subject_id);
    const examDate = String(row.exam_date);
    if (!percentageValuesBySubject.has(subjectId)) percentageValuesBySubject.set(subjectId, new Map());
    percentageValuesBySubject.get(subjectId).set(examDate, row.percentage === null ? null : Number(row.percentage));
    percentageValuesByDateSubject.set(`${examDate}:${subjectId}`, row.percentage === null ? null : Number(row.percentage));
  }
  const percentSeries = percentSubjects.map((subject, index) => {
    const valuesByDate = percentageValuesBySubject.get(String(subject.id)) || new Map();
    return {
      name: subject.name,
      color: CHART_COLORS[index % CHART_COLORS.length],
      values: dates.map((date) => valuesByDate.has(date) ? valuesByDate.get(date) : null),
    };
  }).filter((item) => item.values.some((value) => value !== null));

  const totalChartSeries = recordedTotals.length
    ? [{ name: 'تراز کل', color: 'var(--green)', values: totalValues }]
    : [];
  const chartData = {
    dates: dates.map(shortDate),
    total: totalChartSeries,
    subjectScores: scoreSeries,
    percentages: percentSeries,
  };

  const latestDate = dates.at(-1) || null;
  const rangeText = dates.length
    ? (dates.length === 1 ? fullDate(dates[0]) : `${fullDate(dates[0])} تا ${fullDate(dates.at(-1))}`)
    : 'هنوز آزمونی ثبت نشده است';
  const metricValue = (value) => value === null ? '—' : numberText(value, 1);
  const averageText = averageTotal === null ? '—' : numberText(averageTotal, 1);

  const totalTable = renderTable(
    ['تاریخ آزمون', 'تراز کل'],
    dates.map((date) => [fullDate(date), totalByDate.has(date) && totalByDate.get(date) !== null ? numberText(totalByDate.get(date), 1) : '—']),
    { dateColumn: true, valueClass: 'total-cell', missingAware: true },
  );

  const subjectScorePanels = scoreSubjects.filter((subject) => {
    return subjectScoreRows.some((row) => String(row.subject_id) === String(subject.id) && row.score !== null);
  }).map((subject, index) => {
    const byDate = new Map(subjectScoreRows
      .filter((row) => String(row.subject_id) === String(subject.id))
      .map((row) => [String(row.exam_date), row.score]));
    const rows = dates.map((date) => [
      fullDate(date),
      byDate.has(date) && byDate.get(date) !== null ? numberText(byDate.get(date), 1) : '—',
    ]);
    const color = CHART_COLORS[index % CHART_COLORS.length];
    const count = rows.filter((row) => row[1] !== '—').length;
    return `<article class="panel subject-panel">
      <div class="subject-head"><div class="subject-title"><span class="subject-dot" style="background:${color}"></span><h3>${escapeHtml(subject.name)}</h3></div><span class="subject-meta">${persianDigits(count)} رکورد</span></div>
      ${renderTable(['تاریخ آزمون', 'تراز'], rows, { dateColumn: true, missingAware: true })}
    </article>`;
  }).join('');

  const percentTable = renderTable(
    ['تاریخ آزمون', ...percentSubjects.map((subject) => subject.name)],
    dates.map((date) => [
      fullDate(date),
      ...percentSubjects.map((subject) => {
        const value = percentageValuesByDateSubject.get(`${date}:${subject.id}`);
        return value !== null && value !== undefined ? `${numberText(value, 1)}٪` : '—';
      }),
    ]),
    { dateColumn: true, valueClass: 'percent-cell', missingAware: true },
  );

  const sections = `
    <section class="panel" aria-labelledby="total-score-title">
      <div class="section-head"><div class="section-title-wrap"><span class="section-mark"></span><h2 id="total-score-title">روند تراز کل</h2></div><span class="section-caption">تراز هر آزمون بر اساس تاریخ</span></div>
      ${renderChart('total-score-chart', 'نمودار روند تراز کل', totalChartSeries, { hint: 'عدد هر نقطه، تراز کل همان آزمون را نشان می‌دهد.' })}
      ${totalTable}
    </section>
    <section class="panel" aria-labelledby="subject-scores-title">
      <div class="section-head"><div class="section-title-wrap"><span class="section-mark green"></span><h2 id="subject-scores-title">تراز درس‌ها</h2></div><span class="section-caption">جدول مستقل برای هر درس</span></div>
      <p class="section-note">روند تراز تمام درس‌های دارای داده در یک نمودار مقایسه شده است.</p>
      ${renderChart('subject-score-chart', 'نمودار چندخطی تراز درس‌ها', scoreSeries, { hint: 'برای داده‌های ثبت‌نشده نقطه‌ای رسم نمی‌شود و خط از مقدار صفر عبور نمی‌کند.' })}
      ${subjectScorePanels ? `<div class="subject-grid">${subjectScorePanels}</div>` : '<div class="chart-empty">هنوز تراز درسی ثبت نشده است.</div>'}
    </section>
    <section class="panel" aria-labelledby="percent-title">
      <div class="section-head"><div class="section-title-wrap"><span class="section-mark purple"></span><h2 id="percent-title">گزارش درصدها</h2></div><span class="section-caption">درصد هر درس در آزمون‌های مختلف</span></div>
      <p class="section-note">روند درصد تمام درس‌های دارای داده در یک نمودار چندخطی نمایش داده شده است.</p>
      ${renderChart('subject-percent-chart', 'نمودار چندخطی درصد درس‌ها', percentSeries, { hint: 'هر خط نشان‌دهنده درصد یک درس است؛ مقدارهای ثبت‌نشده نقطه خالی باقی می‌مانند.' })}
      ${percentSubjects.length ? `<div class="table-wrap" id="percent-table-wrap">${percentTable.replace(/^<div class="table-wrap">|<\/div>$/g, '')}</div>` : '<div class="chart-empty">هنوز اطلاعات درصدی ثبت نشده است.</div>'}
      <p class="table-footnote">در صفحه‌های باریک، برای دیدن تمام ستون‌های جدول آن را افقی جابه‌جا کن؛ خود نمودار بدون اسکرول افقی نمایش داده می‌شود.</p>
    </section>`;

  const generatedAt = input.generatedAt instanceof Date ? input.generatedAt : new Date();
  const generatedLabel = Number.isNaN(generatedAt.getTime()) ? '' : persianDigits(generatedAt.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' }));

  return `<!doctype html>
<html lang="fa" dir="rtl" data-theme="${themePreferences.theme}" data-mode="${themePreferences.mode}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="${themePreferences.mode}">
<meta name="theme-color" content="${themeMetaColor}">
<title>گزارش آزمون‌ها | ${escapeHtml(seriesName)} | YPTT</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Vazirmatn:wght@100..900&display=swap" rel="stylesheet">
<style>
:root{color-scheme:dark;--bg:#101318;--glow-bg:rgba(71,92,122,.12);--panel:#171b21;--panel-soft:#21262e;--line:#262c36;--text:#e7eaee;--muted:#98a1ad;--text-soft:#c2c9d2;--cyan:#5b8def;--green:#2dd4bf;--purple:#c084fc;--card-shadow:3px 3px 0 rgba(0,0,0,.5);--panel-shadow:4px 4px 0 rgba(0,0,0,.55)}
*{box-sizing:border-box}body{margin:0;min-width:320px;padding:26px 14px 34px;color:var(--text);background:radial-gradient(ellipse at 12% 0%,var(--glow-bg) 0,transparent 36%),var(--bg);font-family:'Vazirmatn',Tahoma,'Segoe UI',sans-serif;line-height:1.8}body:before{content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;background-image:radial-gradient(circle,rgba(231,234,238,.05) 1px,transparent 1.3px);background-size:16px 16px}main{width:min(100%,960px);margin:0 auto}.hero{padding:10px 3px 22px}.hero-top{display:flex;align-items:center;justify-content:space-between;gap:12px}.hero h1{margin:0;font-size:clamp(25px,5vw,35px);line-height:1.5;letter-spacing:-.5px}.hero-meta{margin-top:5px;color:var(--muted);font-size:12px}.sample-badge{flex:0 0 auto;padding:4px 10px;border:1px solid rgba(91,141,239,.28);border-radius:999px;background:rgba(91,141,239,.09);color:#9bbaff;font-size:10px;white-space:nowrap}.primary-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.metric-main{min-width:0;padding:15px 18px;border:1px solid var(--line);border-radius:17px;background:var(--panel);box-shadow:var(--card-shadow)}.metric-main span{display:block;color:var(--muted);font-size:12px}.metric-main strong{display:block;margin-top:4px;font-size:clamp(20px,3vw,27px);font-weight:750;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.metric-main.total strong{color:var(--green)}.metric-main.exams strong{color:var(--cyan)}.metric-main.average strong{color:var(--s4)}.secondary-metrics{display:flex;flex-wrap:wrap;gap:8px 19px;padding:9px 4px 0;color:var(--muted);font-size:11px}.secondary-metrics b{color:var(--text-soft);font-weight:600}.panel{min-width:0;margin:14px 0 0;padding:19px;border:1px solid var(--line);border-radius:19px;background:var(--panel);box-shadow:var(--panel-shadow)}.section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:13px}.section-title-wrap{min-width:0;display:flex;align-items:center;gap:9px}.section-mark{width:4px;height:21px;flex:0 0 auto;border-radius:5px;background:var(--cyan)}.section-mark.green{background:var(--green)}.section-mark.purple{background:var(--purple)}.section-head h2{margin:0;font-size:17px;font-weight:700}.section-caption{color:var(--muted);font-size:10px;white-space:nowrap}.section-note{margin:-4px 0 12px;color:var(--muted);font-size:11px}.table-wrap{width:100%;max-width:100%;overflow-x:auto;border:1px solid var(--line);border-radius:12px;scrollbar-color:#3a4658 #171b21;scrollbar-width:thin}.rank-table{width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums}.rank-table th,.rank-table td{padding:10px 12px;text-align:right;border-bottom:1px solid var(--line)}.rank-table th{background:var(--panel-soft);color:var(--muted);font-weight:600;white-space:nowrap}.rank-table td{color:var(--text-soft)}.rank-table tbody tr:last-child td{border-bottom:0}.rank-table tbody tr:nth-child(even){background:rgba(255,255,255,.018)}.rank-table tbody tr:hover{background:rgba(91,141,239,.055)}.rank-table .date-cell{color:var(--muted);white-space:nowrap}.rank-table .value-cell{color:var(--text);font-weight:700}.rank-table .total-cell{color:var(--green);font-weight:750}.rank-table .missing{color:#66717f;font-weight:400}.rank-table .percent-cell{color:#9bbaff;font-weight:700}.empty-cell{text-align:center!important;color:var(--muted)!important}.subject-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:14px}.subject-panel{margin:0;padding:16px}.subject-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}.subject-title{display:flex;align-items:center;gap:8px;min-width:0}.subject-dot{width:9px;height:9px;flex:0 0 auto;border-radius:3px;box-shadow:1px 1px 0 rgba(0,0,0,.4)}.subject-head h3{margin:0;color:var(--text);font-size:14px;font-weight:700}.subject-meta{color:var(--muted);font-size:10px;white-space:nowrap}.subject-panel .rank-table th,.subject-panel .rank-table td{padding:9px 10px}.subject-panel .rank-table{font-size:11px}.chart-block{margin:2px 0 15px;padding:10px 10px 8px;border:1px solid var(--line);border-radius:14px;background:linear-gradient(180deg,rgba(255,255,255,.018),rgba(255,255,255,.006))}.chart-scroll{width:100%;max-width:100%;overflow:hidden}.line-chart{display:block;width:100%;max-width:100%;min-width:0;height:250px;overflow:visible}.total-point-label{fill:var(--total-value-color);font-family:'Vazirmatn',Tahoma,sans-serif;font-size:12px;font-weight:800;text-anchor:middle;paint-order:stroke;stroke:var(--panel);stroke-width:5px;stroke-linejoin:round}.chart-grid-line{stroke:#2a303b;stroke-width:1;stroke-dasharray:3 7}.chart-axis-label{fill:var(--muted);font-family:'Vazirmatn',Tahoma,sans-serif;font-size:12px}.chart-series-path{fill:none;stroke-width:4.5;stroke-linecap:round;stroke-linejoin:round}.chart-point{stroke:var(--panel);stroke-width:3}.chart-legend{margin:5px 8px 1px}.chart-legend .legend-item{font-size:11px}.chart-legend .legend-dot{width:9px;height:9px}.chart-hint{margin:3px 5px 0;color:var(--muted);font-size:10px}.legend-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px 15px;margin-top:11px;color:var(--muted);font-size:10px}.legend-item{display:inline-flex;align-items:center;gap:6px}.legend-dot{width:7px;height:7px;border-radius:50%}.chart-empty{padding:23px 12px;border:1px dashed var(--line);border-radius:12px;color:var(--muted);font-size:12px;text-align:center}.table-footnote{margin:8px 2px 0;color:var(--muted);font-size:10px}.footer{padding:19px 0 2px;color:var(--muted);text-align:center;font-size:10px}
@media(max-width:720px){body{padding:17px 10px 25px}.subject-grid{grid-template-columns:1fr}.panel{padding:16px}}
@media(max-width:520px){.primary-metrics{grid-template-columns:1fr 1fr}.metric-main.average{grid-column:1/-1}.hero-top{align-items:flex-start}.section-head h2{font-size:15px}.section-caption{font-size:9px}.rank-table th,.rank-table td{padding:9px 10px}.chart-block{padding:7px 4px 6px}.chart-legend{gap:7px 11px}.chart-hint{font-size:9px}.rank-table{font-size:11px}#percent-table-wrap .rank-table{min-width:470px}}
@media(max-width:370px){.primary-metrics{grid-template-columns:1fr}.metric-main.average{grid-column:auto}.sample-badge{display:none}}
${buildThemeCss(themePreferences)}
.rank-table .percent-cell{color:var(--percentage-color,var(--cyan))}.total-point-label{fill:var(--total-value-color)}.chart-grid-line{stroke:var(--grid)}.sample-badge{border-color:var(--sample-badge-border);background:var(--sample-badge-bg);color:var(--sample-badge-text)}
</style>
</head>
<body>
<main>
<header class="hero"><div class="hero-top"><h1>گزارش آزمون‌ها</h1><span class="sample-badge">YPTT · گزارش شخصی</span></div><div class="hero-meta">${escapeHtml(seriesName)} · ${escapeHtml(rangeText)}</div></header>
<section aria-label="خلاصه اطلاعات"><div class="primary-metrics">
<div class="metric-main total"><span>آخرین تراز کل ثبت‌شده</span><strong>${metricValue(lastTotal)}</strong></div>
<div class="metric-main exams"><span>تعداد آزمون‌های ثبت‌شده</span><strong>${persianDigits(exams.length)}</strong></div>
<div class="metric-main average"><span>میانگین تراز کل</span><strong>${averageText}</strong></div>
</div><div class="secondary-metrics"><span>آخرین تاریخ آزمون: <b>${latestDate ? fullDate(latestDate) : '—'}</b></span><span>ترازهای کل ثبت‌شده: <b>${persianDigits(recordedTotals.length)}</b></span><span>تاریخ تولید: <b>${generatedLabel || '—'}</b></span></div></section>
${sections}
<footer class="footer">YPTT · گزارش آزمون‌ها · این فایل بر اساس اطلاعات ثبت‌شده در سری انتخاب‌شده ساخته شده است.</footer>
</main>
<script>
(() => {
  const data = ${safeJson(chartData)};
  const NS = 'http://www.w3.org/2000/svg';
  const height = 250;
  const top = 35;
  const bottom = 190;
  const fa = (value, digits = 0) => new Intl.NumberFormat('fa-IR', { maximumFractionDigits: digits }).format(value);
  function svg(tag, attrs = {}, text = null) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (text !== null) node.textContent = String(text);
    return node;
  }
  function smoothPath(points) {
    if (points.length < 2) return '';
    let path = 'M ' + points[0].x + ' ' + points[0].y;
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[Math.max(0, i - 1)];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[Math.min(points.length - 1, i + 2)];
      const c1x = p1.x + (p2.x - p0.x) / 6;
      const c1y = p1.y + (p2.y - p0.y) / 6;
      const c2x = p2.x - (p3.x - p1.x) / 6;
      const c2y = p2.y - (p3.y - p1.y) / 6;
      path += ' C ' + c1x + ' ' + c1y + ', ' + c2x + ' ' + c2y + ', ' + p2.x + ' ' + p2.y;
    }
    return path;
  }
  function splitSegments(points) {
    const result = [];
    let current = [];
    for (const point of points) {
      if (point) current.push(point);
      else if (current.length) { result.push(current); current = []; }
    }
    if (current.length) result.push(current);
    return result;
  }
  function drawChart(id, series, config = {}) {
    const root = document.getElementById(id);
    if (!root || !series.length) return;
    root.replaceChildren();
    const values = series.flatMap((item) => item.values.filter((value) => Number.isFinite(value)));
    if (!values.length) return;
    const width = Math.max(260, Math.round(root.getBoundingClientRect().width || 320));
    const bounds = { left: 54, right: width - 18, top, bottom };
    root.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    const rawMin = config.fixedPercent ? 0 : values.reduce((min, value) => Math.min(min, value), Number.POSITIVE_INFINITY);
    const rawMax = config.fixedPercent ? 100 : values.reduce((max, value) => Math.max(max, value), Number.NEGATIVE_INFINITY);
    const span = Math.max(1, rawMax - rawMin);
    const padding = config.fixedPercent ? 0 : Math.max(span * 0.16, Math.abs(rawMax) * 0.015, 25);
    const min = config.fixedPercent ? 0 : Math.floor((rawMin - padding) / 100) * 100;
    const max = config.fixedPercent ? 100 : Math.ceil((rawMax + padding) / 100) * 100;
    const tickCount = 5;
    const ticks = Array.from({ length: tickCount }, (_, i) => min + (max - min) * i / (tickCount - 1));
    const yAt = (value) => bounds.bottom - ((value - min) / (max - min || 1)) * (bounds.bottom - bounds.top);
    const xAt = (index) => data.dates.length <= 1
      ? (bounds.left + bounds.right) / 2
      : bounds.left + index * (bounds.right - bounds.left) / (data.dates.length - 1);

    ticks.forEach((tick) => {
      const y = yAt(tick);
      root.appendChild(svg('line', { x1: bounds.left - 7, y1: y, x2: bounds.right + 2, y2: y, class: 'chart-grid-line' }));
      root.appendChild(svg('text', { x: bounds.left - 13, y: y + 4, class: 'chart-axis-label', 'text-anchor': 'end' }, fa(Math.round(tick)) + (config.suffix || '')));
    });

    const step = Math.max(1, Math.ceil(data.dates.length / 7));
    const labelIndexes = new Set();
    for (let index = 0; index < data.dates.length; index += step) labelIndexes.add(index);
    if (data.dates.length) labelIndexes.add(data.dates.length - 1);
    data.dates.forEach((date, index) => {
      const x = xAt(index);
      if (labelIndexes.has(index)) {
        root.appendChild(svg('line', { x1: x, y1: bounds.bottom, x2: x, y2: bounds.bottom + 5, stroke: 'var(--grid)', 'stroke-width': 1 }));
        root.appendChild(svg('text', { x, y: 222, class: 'chart-axis-label', 'text-anchor': 'middle' }, date));
      }
    });

    series.forEach((item, seriesIndex) => {
      const points = item.values.map((value, index) => value === null || value === undefined || !Number.isFinite(value)
        ? null
        : ({ x: xAt(index), y: yAt(value), value, index }));
      const segments = splitSegments(points);
      segments.forEach((segment) => {
        if (segment.length > 1) {
          if (config.area && seriesIndex === 0) {
            const areaPath = smoothPath(segment) + ' L ' + segment.at(-1).x + ' ' + bounds.bottom + ' L ' + segment[0].x + ' ' + bounds.bottom + ' Z';
            const defs = svg('defs');
            const gradientId = id + '-area-' + seriesIndex;
            const gradient = svg('linearGradient', { id: gradientId, x1: '0', y1: '0', x2: '0', y2: '1' });
            gradient.appendChild(svg('stop', { offset: '0%', 'stop-color': item.color, 'stop-opacity': '.20' }));
            gradient.appendChild(svg('stop', { offset: '100%', 'stop-color': item.color, 'stop-opacity': '0' }));
            defs.appendChild(gradient);
            root.appendChild(defs);
            root.appendChild(svg('path', { d: areaPath, fill: 'url(#' + gradientId + ')' }));
          }
          root.appendChild(svg('path', { d: smoothPath(segment), class: 'chart-series-path', stroke: item.color }));
        }
      });
      const visiblePointCount = points.filter(Boolean).length;
      const labelStep = Math.max(1, Math.ceil(visiblePointCount / 14));
      const lastValidIndex = points.reduce((last, point, index) => point ? index : last, -1);
      points.forEach((point, index) => {
        if (!point) return;
        const marker = svg('circle', { cx: point.x, cy: point.y, r: 5.2, class: 'chart-point', fill: item.color });
        marker.appendChild(svg('title', {}, item.name + ' · ' + data.dates[index] + ' · ' + fa(point.value) + (config.suffix || '')));
        root.appendChild(marker);
        if (config.showPointLabels && (index % labelStep === 0 || index === lastValidIndex)) {
          const label = svg('text', { x: point.x, y: point.y - 13, class: 'total-point-label' }, fa(point.value));
          root.appendChild(label);
        }
      });
    });
  }
  function renderAll() {
    drawChart('total-score-chart', data.total, { area: true, showPointLabels: true });
    drawChart('subject-score-chart', data.subjectScores, {});
    drawChart('subject-percent-chart', data.percentages, { fixedPercent: true, suffix: '٪' });
  }
  renderAll();
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(renderAll);
    document.querySelectorAll('.chart-scroll').forEach((item) => observer.observe(item));
  } else {
    window.addEventListener('resize', renderAll, { passive: true });
  }
})();
</script>
</body>
</html>`;
}
