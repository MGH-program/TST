// HTML report design, chart data and the DB -> HTML pipeline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as dbApi from '../src/database.js';
import { buildReportHtml } from '../src/report-html.js';
import { REPORT_CSS, REPORT_BODY, REPORT_SCRIPT_REST } from '../src/report-assets.js';
import { generateModuleSource, buildAssets } from '../scripts/build-report-assets.mjs';
import {
  buildReportData, hourlyDistribution, jalaliRangeLabel, dayLabel, saturdayFirstWeekdayIndex, saturdayWeekStartDate, MAX_SUBJECT_SERIES, OTHER_SUBJECTS_LABEL,
} from '../src/report-data.js';
import {
  buildPreviewReportForEndDate, buildGroupReportForEndDate, buildDailyReportForDate, renderReportHtml, runDailyCron,
} from '../src/reports.js';
import { createTestDb, installFetchStub, makeEnv, TZ } from './helpers.js';

const OFFSET = 3.5 * 3600000;
const localMs = (date, hour, minute = 0) => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d, hour, minute) - OFFSET;
};

async function addSession(db, { userId = 100, subject, date, hour, minute = 0, seconds, chatId = null }) {
  const startedAt = localMs(date, hour, minute);
  await dbApi.insertSession(db, {
    userId, subjectId: null, subjectName: subject, normName: subject.toLowerCase(),
    startedAt, endedAt: startedAt + seconds * 1000, durationS: seconds, studyDate: date,
    createdAt: startedAt + seconds * 1000, chatId,
  });
}

// The data object the chart script receives is embedded as JSON before ",fa=value=>".
function embeddedData(html) {
  const start = html.indexOf('const reportData=') + 'const reportData='.length;
  const end = html.indexOf(',fa=value=>', start);
  return JSON.parse(html.slice(start, end));
}

// ---------------------------------------------------------------------------
// Template stays in sync with the reference design
// ---------------------------------------------------------------------------

test('src/report-assets.js is generated from reference/study-report-final.html', () => {
  const onDisk = readFileSync(new URL('../src/report-assets.js', import.meta.url), 'utf8');
  assert.equal(onDisk, generateModuleSource(), 'run: node scripts/build-report-assets.mjs');
});

test('asset build fails loudly if the reference no longer matches a patch', () => {
  const reference = readFileSync(new URL('../reference/study-report-final.html', import.meta.url), 'utf8');
  assert.throws(() => buildAssets(reference.replace('id="reportTitle"', 'id="renamed"')), /patch "body: title"/);
});

test('the template uses one combined chart, a Saturday-first rhythm calendar, and stays dark-only', () => {
  for (const id of ['subjectDonut', 'donutSegments', 'subjectLegend', 'hourChart', 'combinedChart', 'combinedChartWrap', 'combinedLegend', 'analysisList']) {
    assert.ok(REPORT_BODY.includes(`id="${id}"`), `missing #${id}`);
  }
  assert.ok(REPORT_BODY.includes('class="panel rhythm-panel"'), 'the adjacent panel is now the study rhythm calendar');
  for (const weekday of ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه']) assert.ok(REPORT_BODY.includes(weekday), `missing weekday ${weekday}`);
  for (const id of ['studyCalendar', 'rhythmCaption', 'activeStudyDays', 'longestStudyStreak']) assert.ok(REPORT_BODY.includes(`id="${id}"`), `missing #${id}`);
  for (const text of ['توزیع زمان بین درس‌ها', 'توزیع مطالعه در ساعات روز', 'روند و ترکیب مطالعه در روزهای بازه', 'تحلیل نمودارها']) {
    assert.ok(REPORT_BODY.includes(text), `missing title ${text}`);
  }
  assert.doesNotMatch(REPORT_BODY, /id="(?:trendChart|areaChart|areaLegend)"|ترکیب مطالعه در طول هفته/);
  assert.ok(REPORT_CSS.includes('color-scheme:dark;'));
  assert.ok(REPORT_CSS.includes('.combined-total-line'));
  assert.ok(REPORT_CSS.includes('--total-line:#438fd2;'), 'the total series uses a more visible medium blue');
  assert.ok(REPORT_CSS.includes('stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round'), 'the total line is slim, visible, and rounded');
  assert.doesNotMatch(REPORT_CSS, /combined-total-halo/, 'the total line has no heavy outline halo');
  assert.match(REPORT_SCRIPT_REST, /const makeSeriesSegments=values=>/);
  assert.match(REPORT_SCRIPT_REST, /const seriesSegments=subjects\.map\(\(subject,subjectIndex\)=>makeSeriesSegments\(rows\.map\(row=>row\[subjectIndex\]\)\)\)/, 'each non-negative subject series is interpolated independently');
  assert.match(REPORT_SCRIPT_REST, /const topBoundary=boundaries\[boundaries\.length-1\]/, 'the total line follows the top of the stacked areas');
  assert.match(REPORT_SCRIPT_REST, /Math\.max\(minValue,Math\.min\(maxValue/g, 'curve handles are clamped to each subject segment to prevent overshoot');
  assert.doesNotMatch(REPORT_SCRIPT_REST, /straightLine/, 'the chart no longer uses angular-only line segments');
  assert.ok(REPORT_CSS.includes('.rhythm-panel'));
  assert.ok(REPORT_CSS.includes('.rhythm-content{display:grid;grid-template-columns:minmax(0,1fr) 82px;'), 'calendar gets the flexible track and stats keep a fixed side column');
  assert.ok(REPORT_CSS.includes('.rhythm-calendar-wrap{min-width:0;width:100%}'), 'calendar wrapper fills its grid track');
  assert.ok(REPORT_CSS.includes('grid-template-columns:repeat(7,minmax(0,1fr))'), 'all seven weekday columns expand evenly');
  assert.ok(REPORT_CSS.includes('.rhythm-day{width:100%;height:auto;aspect-ratio:1;'), 'heatmap cells stay square while expanding');
  assert.ok(REPORT_SCRIPT_REST.includes('function renderRhythmCalendar()'));
  assert.ok(REPORT_SCRIPT_REST.includes('renderRhythmCalendar();'));
  assert.doesNotMatch(REPORT_CSS, /prefers-color-scheme|color-scheme:light|@media print/);
  assert.match(REPORT_SCRIPT_REST, /function renderCombinedChart\(\)/);
  assert.match(REPORT_SCRIPT_REST, /function trendView\(\)/);
  assert.doesNotMatch(REPORT_SCRIPT_REST, /function renderTrend\(\)|function renderAreaChart\(\)/);
  assert.doesNotMatch(REPORT_SCRIPT_REST, /theme|localStorage/i);
});

test('report loads Vazirmatn from Google Fonts without external scripts or images', () => {
  const html = buildReportHtml({ title: 'x', daily: [] });
  assert.match(html, /fonts\.googleapis\.com\/css2\?family=Vazirmatn/);
  assert.match(html, /fonts\.gstatic\.com/);
  assert.doesNotMatch(html, /<script[^>]+src=|<img[^>]+src=|@import|url\(https?:/);
  assert.equal((html.match(/<script>/g) || []).length, 1);
});

// ---------------------------------------------------------------------------
// Chart data
// ---------------------------------------------------------------------------

test('hourlyDistribution splits a session across the local hours it covers', () => {
  // 08:45 -> 09:30 Tehran: 15 min in hour 8, 30 min in hour 9.
  const rows = [{ duration_s: 2700, started_at: localMs('2026-12-04', 8, 45), ended_at: localMs('2026-12-04', 9, 30) }];
  const hours = hourlyDistribution(rows, TZ);
  assert.equal(hours[8], 900);
  assert.equal(hours[9], 1800);
  assert.equal(hours.reduce((a, b) => a + b, 0), 2700);
});

test('hourlyDistribution is DST-correct (New York spring-forward: 01:30 EST -> 03:30 EDT is one real hour)', () => {
  const rows = [{ duration_s: 3600, started_at: Date.UTC(2026, 2, 8, 6, 30), ended_at: Date.UTC(2026, 2, 8, 7, 30) }];
  const hours = hourlyDistribution(rows, 'America/New_York');
  assert.equal(hours[1], 1800);
  assert.equal(hours[2], 0, 'the skipped 02:00 hour gets nothing');
  assert.equal(hours[3], 1800);
});

test('hourlyDistribution ignores empty sessions and tolerates bad timestamps', () => {
  const hours = hourlyDistribution([
    { duration_s: 0, started_at: 1, ended_at: 2 },
    { duration_s: 60, started_at: null, ended_at: null },
    { duration_s: 60, started_at: localMs('2026-12-04', 23, 59), ended_at: localMs('2026-12-04', 23, 59) },
  ], TZ);
  assert.equal(hours[23], 60);
  assert.equal(hours.reduce((a, b) => a + b, 0), 60);
});

test('Jalali period labels follow the reference format', () => {
  assert.equal(jalaliRangeLabel('2026-11-28', '2026-12-04'), '۷ تا ۱۳ آذر ۱۴۰۵');
  assert.equal(jalaliRangeLabel('2026-12-01', '2026-12-04'), '۱۰ تا ۱۳ آذر ۱۴۰۵');
  assert.equal(jalaliRangeLabel('2026-03-15', '2026-03-25'), '۲۴ اسفند ۱۴۰۴ تا ۵ فروردین ۱۴۰۵');
  assert.equal(dayLabel('2026-12-04'), '۱۳ آذر');
});

function sampleRows() {
  const mk = (subject, date, hour, minutes) => {
    const startedAt = localMs(date, hour);
    return { subject_name: subject, norm_name: subject.toLowerCase(), study_date: date, duration_s: minutes * 60, started_at: startedAt, ended_at: startedAt + minutes * 60000 };
  };
  return [mk('A', '2026-12-02', 9, 60), mk('B', '2026-12-03', 10, 30), mk('A', '2026-12-04', 11, 45), mk('C', '2026-12-04', 14, 15)];
}

test('Saturday-first weekday index maps Saturday to 0 and Friday to 6', () => {
  assert.equal(saturdayFirstWeekdayIndex('2026-12-05'), 0); // Saturday
  assert.equal(saturdayFirstWeekdayIndex('2026-12-06'), 1); // Sunday
  assert.equal(saturdayFirstWeekdayIndex('2026-12-11'), 6); // Friday
});

test('Saturday week start rounds a date back without crossing the local-date boundary', () => {
  assert.equal(saturdayWeekStartDate('2026-12-05'), '2026-12-05');
  assert.equal(saturdayWeekStartDate('2026-12-06'), '2026-12-05');
  assert.equal(saturdayWeekStartDate('2026-12-04'), '2026-11-28');
});

test('buildReportData: multi-day totals, subjects and per-day breakdown come from the rows', () => {
  const rows = sampleRows();
  const calendarRows = [
    ...rows,
    { subject_name: 'A', norm_name: 'a', study_date: '2026-11-28', duration_s: 1200, started_at: localMs('2026-11-28', 9), ended_at: localMs('2026-11-28', 9) + 1200000 },
    { subject_name: 'B', norm_name: 'b', study_date: '2026-11-29', duration_s: 900, started_at: localMs('2026-11-29', 10), ended_at: localMs('2026-11-29', 10) + 900000 },
  ];
  const data = buildReportData({ title: 't', periodLabel: 'p', startDate: '2026-12-02', endDate: '2026-12-04', timeZone: TZ, rows, sevenRows: rows, calendarRows });
  assert.deepEqual(data.daily.map((d) => d.seconds), [3600, 1800, 3600]);
  assert.deepEqual(data.subjects.map((s) => [s.name, s.seconds]), [['A', 6300], ['B', 1800], ['C', 900]]);
  assert.deepEqual(data.dailySubjects.map((d) => d.values), [[3600, 0, 0], [0, 1800, 0], [2700, 0, 900]]);
  data.daily.forEach((day, index) => assert.equal(data.dailySubjects[index].values.reduce((a, b) => a + b, 0), day.seconds));
  assert.equal(data.sessions, 4);
  assert.equal(data.recentSevenDays.length, 7);
  assert.equal(data.recentSevenDays.reduce((a, b) => a + b, 0), 9000);
  assert.equal(data.hourlySeconds[9], 3600);
  assert.equal(data.hourlySeconds[14], 900);
  assert.equal(data.trendDays, undefined);
  assert.deepEqual(data.calendarDays.map((day) => day.weekdayIndex), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(data.calendarDays.map((day) => day.date), ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  assert.deepEqual(data.calendarDays.map((day) => day.seconds), [1200, 900, 0, 0, 3600, 1800, 3600]);
});

test('buildReportData: a one-day report draws trend/area charts over the 7 days ending that day', () => {
  const rows = sampleRows();
  const day = rows.filter((r) => r.study_date === '2026-12-04');
  const data = buildReportData({ title: 't', periodLabel: 'p', startDate: '2026-12-04', endDate: '2026-12-04', timeZone: TZ, rows: day, sevenRows: rows });
  assert.equal(data.daily.length, 1);
  assert.equal(data.daily[0].seconds, 3600);
  assert.equal(data.trendDays.length, 7);
  assert.equal(data.trendDays.at(-1).seconds, 3600);
  assert.equal(data.calendarDays.length, 7);
  assert.deepEqual(data.calendarDays.map((day) => day.weekdayIndex), [0, 1, 2, 3, 4, 5, 6]);
  data.trendDays.forEach((day, index) => assert.equal(data.trendDailySubjects[index].values.reduce((a, b) => a + b, 0), day.seconds));
  assert.deepEqual(data.subjects.map((s) => s.name).sort(), ['A', 'C']);
  // Same subject, same colour in the donut and in the area legend.
  for (const subject of data.subjects) {
    assert.equal(data.trendSubjects.find((s) => s.name === subject.name).color, subject.color);
  }
});

test('buildReportData: subjects beyond the palette are merged into one "other" series', () => {
  const rows = Array.from({ length: MAX_SUBJECT_SERIES + 3 }, (_, i) => {
    const startedAt = localMs('2026-12-04', 8 + (i % 10));
    return { subject_name: `S${i}`, norm_name: `s${i}`, study_date: '2026-12-04', duration_s: (100 - i) * 60, started_at: startedAt, ended_at: startedAt + (100 - i) * 60000 };
  });
  const data = buildReportData({ title: 't', periodLabel: 'p', startDate: '2026-12-02', endDate: '2026-12-04', timeZone: TZ, rows, sevenRows: rows });
  assert.equal(data.subjects.length, MAX_SUBJECT_SERIES + 1);
  assert.equal(data.subjects.at(-1).name, OTHER_SUBJECTS_LABEL);
  const total = rows.reduce((a, r) => a + r.duration_s, 0);
  assert.equal(data.subjects.reduce((a, s) => a + s.seconds, 0), total);
  assert.equal(data.dailySubjects.flatMap((d) => d.values).reduce((a, b) => a + b, 0), total);
});

// ---------------------------------------------------------------------------
// Robustness: empty data, hostile names
// ---------------------------------------------------------------------------

test('empty data still produces a complete report with no sample values left over', () => {
  const data = buildReportData({ title: 'گزارش خالی', periodLabel: 'p', startDate: '2026-11-28', endDate: '2026-12-04', timeZone: TZ, rows: [], sevenRows: [] });
  const html = buildReportHtml(data);
  assert.ok(html.includes('<strong id="totalStudy">۰ ثانیه</strong>'));
  assert.deepEqual(embeddedData(html).subjects, []);
  assert.equal(embeddedData(html).hourlySeconds.length, 24);
  assert.equal(embeddedData(html).daily.length, 7);
  // Strings that only exist in the reference's sample data must not leak into the page markup.
  const markup = html.replace(/<script>[\s\S]*<\/script>/, '');
  for (const sample of ['۱۲ دقیقه و ۸ ثانیه', 'ریاضی', 'فیزیک', 'شیمی', '۷ تا ۱۳ آذر']) {
    assert.ok(!markup.includes(sample), `sample value leaked: ${sample}`);
  }
});

test('hostile subject and member names cannot break out of the page or script', () => {
  const evil = '</script><script>alert(1)</script><img src=x onerror=alert(2)>';
  const html = buildReportHtml({
    title: evil,
    periodLabel: evil,
    sessions: 1,
    subjects: [{ name: evil, seconds: 60, color: 'var(--s1)' }],
    dailySubjects: [{ label: 'x', values: [60] }],
    daily: [{ label: evil, seconds: 60 }],
    activeLine: evil,
    groupData: { people: [{ name: evil, totalSeconds: 60, sessionCount: 1 }], subjectRankings: [{ name: evil, people: [{ name: evil, seconds: 60 }] }] },
  });
  assert.equal((html.match(/<script>/g) || []).length, 1, 'no injected script element');
  assert.ok(!html.includes('<img'), 'no raw tags from user text');
  assert.equal(embeddedData(html).subjects[0].name, evil, 'name survives intact inside the JSON');
});

test('non-finite or negative numbers are sanitised before reaching the chart script', () => {
  const html = buildReportHtml({
    title: 't', sessions: -3,
    subjects: [{ name: 'A', seconds: NaN, color: 'red' }, { name: 'B', seconds: -5 }, { name: 'C', seconds: 30, color: 'url(javascript:1)' }],
    daily: [{ label: 'd', seconds: Infinity }, { label: 'e', seconds: 30 }],
    hourlySeconds: [1, 'x', -4],
  });
  const data = embeddedData(html);
  assert.deepEqual(data.subjects.map((s) => s.name), ['C']);
  assert.match(data.subjects[0].color, /^var\(--s\d\)$/);
  assert.deepEqual(data.daily.map((d) => d.seconds), [0, 30]);
  assert.equal(data.hourlySeconds.length, 24);
  assert.ok(data.hourlySeconds.every((v) => v >= 0 && Number.isFinite(v)));
  assert.equal(data.sessions, 0);
});

// ---------------------------------------------------------------------------
// Full pipeline: D1 rows -> every report type -> HTML
// ---------------------------------------------------------------------------

async function seedPersonal(db) {
  await addSession(db, { subject: 'Math', date: '2026-12-02', hour: 9, seconds: 3600 });
  await addSession(db, { subject: 'Physics', date: '2026-12-03', hour: 10, seconds: 1800 });
  await addSession(db, { subject: 'Math', date: '2026-12-04', hour: 8, minute: 45, seconds: 2700 });
  await addSession(db, { subject: 'Chem', date: '2026-12-04', hour: 14, seconds: 900 });
}

test('personal N-day report: real totals, hourly buckets and period label', async () => {
  const db = createTestDb();
  await seedPersonal(db);
  const report = await buildPreviewReportForEndDate(makeEnv(db), 100, '2026-12-04', 3, localMs('2026-12-04', 20));
  const html = renderReportHtml(report);
  const data = embeddedData(html);
  assert.equal(data.title, 'گزارش ۳ روز گذشته');
  assert.equal(data.periodLabel, '۱۱ تا ۱۳ آذر ۱۴۰۵ · ۳ روز اخیر');
  assert.deepEqual(data.daily.map((d) => d.seconds), [3600, 1800, 3600]);
  assert.equal(data.sessions, 4);
  assert.equal(data.hourlySeconds[8], 900); // 08:45-09:30 on the last day: 15 min in hour 8 ...
  assert.equal(data.hourlySeconds[9], 3600 + 1800); // ... 30 min in hour 9, plus the 09:00 hour-long session two days earlier
  assert.equal(data.hourlySeconds[10], 1800);
  assert.equal(data.hourlySeconds[14], 900);
  assert.deepEqual(data.subjects.map((s) => s.name), ['Math', 'Physics', 'Chem']);
  assert.equal(data.calendarDays[0].date, '2026-11-28', 'the rhythm calendar opens at the Saturday of the first report week');
  assert.equal(data.calendarDays.length, 7);
  assert.ok(html.includes('<strong id="totalStudy">۲ ساعت و ۳۰ دقیقه</strong>'));
});

test('10-day report includes the previous partial week in rhythm only, with real earlier study data', async () => {
  const db = createTestDb();
  await addSession(db, { subject: 'Chem', date: '2026-11-28', hour: 9, seconds: 900 }); // outside the 10-day report
  await addSession(db, { subject: 'Math', date: '2026-11-29', hour: 10, seconds: 1200 });
  await addSession(db, { subject: 'Physics', date: '2026-12-08', hour: 11, seconds: 1800 });

  const report = await buildPreviewReportForEndDate(makeEnv(db), 100, '2026-12-08', 10, localMs('2026-12-08', 20));
  const data = embeddedData(renderReportHtml(report));

  assert.equal(data.daily.length, 10);
  assert.equal(data.daily.reduce((total, day) => total + day.seconds, 0), 3000, 'the report total excludes the added previous-week day');
  assert.equal(data.calendarDays[0].date, '2026-11-28');
  assert.equal(data.calendarDays.length, 11);
  assert.equal(data.calendarDays[0].seconds, 900, 'the extra Saturday shows its actual session duration');
  assert.equal(data.calendarDays[1].seconds, 1200);
  assert.equal(data.periodLabel, '۸ تا ۱۷ آذر ۱۴۰۵ · ۱۰ روز اخیر');
});

test('30-day reports keep the exact selected start date instead of expanding to a previous week', async () => {
  const db = createTestDb();
  const report = await buildPreviewReportForEndDate(makeEnv(db), 100, '2026-12-04', 30, localMs('2026-12-04', 20));
  const data = embeddedData(renderReportHtml(report));
  assert.equal(data.daily.length, 30);
  assert.equal(data.calendarDays.length, 30);
  assert.equal(data.calendarDays[0].date, '2026-11-05');
  assert.equal(data.calendarDays[0].weekdayIndex, 5);
});

test('personal daily report keeps the day headline and 7-day average', async () => {
  const db = createTestDb();
  await seedPersonal(db);
  const report = await buildPreviewReportForEndDate(makeEnv(db), 100, '2026-12-04', 1, localMs('2026-12-04', 20));
  const data = embeddedData(renderReportHtml(report));
  assert.equal(data.daily.length, 1);
  assert.equal(data.daily[0].seconds, 3600);
  assert.equal(data.trendDays.length, 7);
  assert.equal(data.recentSevenDays.reduce((a, b) => a + b, 0), 9000);
  assert.match(data.periodLabel, /گزارش روزانه$/);
  assert.equal(report.avg7Seconds, Math.round(9000 / 7));
});

test('previous-day (nightly button) report uses the same template and data', async () => {
  const db = createTestDb();
  await seedPersonal(db);
  const report = await buildDailyReportForDate(makeEnv(db), 100, '2026-12-04');
  const data = embeddedData(renderReportHtml(report));
  assert.equal(data.daily[0].seconds, 3600);
  assert.equal(data.trendDays.length, 7);
  assert.equal(data.hourlySeconds[8], 900);
});

test('a daily report extends rhythm to the Saturday of its seven-day trend window', async () => {
  const db = createTestDb();
  await addSession(db, { subject: 'Earlier', date: '2026-11-30', hour: 9, seconds: 600 }); // outside the seven-day trend
  await addSession(db, { subject: 'Recent', date: '2026-12-03', hour: 10, seconds: 1200 });
  await addSession(db, { subject: 'Today', date: '2026-12-09', hour: 11, seconds: 1800 });

  const report = await buildDailyReportForDate(makeEnv(db), 100, '2026-12-09');
  const data = embeddedData(renderReportHtml(report));

  assert.equal(data.daily.length, 1);
  assert.equal(data.daily[0].seconds, 1800);
  assert.equal(data.recentSevenDays.reduce((total, seconds) => total + seconds, 0), 3000);
  assert.equal(data.calendarDays[0].date, '2026-11-28');
  assert.equal(data.calendarDays[0].seconds, 0);
  assert.equal(data.calendarDays[2].date, '2026-11-30');
  assert.equal(data.calendarDays[2].seconds, 600);
  assert.equal(data.calendarDays.length, 12);
});

test('group report: only that group, ranking tables, shared design', async () => {
  const db = createTestDb();
  await dbApi.ensureUser(db, 100, 'Ali', false, 1);
  await dbApi.ensureUser(db, 200, 'Sara', false, 1);
  await addSession(db, { userId: 100, subject: 'Math', date: '2026-12-04', hour: 9, seconds: 3600, chatId: -500 });
  await addSession(db, { userId: 200, subject: 'Math', date: '2026-12-04', hour: 9, seconds: 1800, chatId: -500 });
  await addSession(db, { userId: 200, subject: 'Other', date: '2026-12-04', hour: 9, seconds: 7200, chatId: -999 });
  const html = renderReportHtml(await buildGroupReportForEndDate(makeEnv(db), -500, '2026-12-04', 7));
  const data = embeddedData(html);
  assert.equal(data.daily.reduce((a, d) => a + d.seconds, 0), 5400);
  assert.deepEqual(data.subjects.map((s) => s.name), ['Math']);
  assert.ok(html.includes('Ali') && html.includes('Sara') && html.includes('رتبه‌بندی مجموع مطالعه'));
  assert.ok(!html.includes('Other'));
  assert.ok(html.includes('id="combinedChart"') && html.includes('class="panel rhythm-panel"'));
  assert.ok(html.includes('id="studyCalendar"'));
});

test('10-day group report includes previous-week sessions in rhythm without adding them to group totals', async () => {
  const db = createTestDb();
  await dbApi.ensureUser(db, 100, 'Ali', false, 1);
  await dbApi.ensureUser(db, 200, 'Sara', false, 1);
  await addSession(db, { userId: 100, subject: 'Old group study', date: '2026-11-28', hour: 9, seconds: 900, chatId: -500 });
  await addSession(db, { userId: 100, subject: 'Math', date: '2026-11-29', hour: 10, seconds: 1200, chatId: -500 });
  await addSession(db, { userId: 200, subject: 'Other group', date: '2026-11-28', hour: 11, seconds: 3600, chatId: -999 });

  const report = await buildGroupReportForEndDate(makeEnv(db), -500, '2026-12-08', 10);
  const data = embeddedData(renderReportHtml(report));

  assert.equal(data.daily.reduce((total, day) => total + day.seconds, 0), 1200);
  assert.equal(data.calendarDays[0].date, '2026-11-28');
  assert.equal(data.calendarDays[0].seconds, 900);
  assert.equal(data.calendarDays[1].seconds, 1200);
  assert.equal(data.subjects.some((subject) => subject.name === 'Old group study'), false, 'pre-period subjects do not affect period breakdowns');
});

test('nightly cron report object renders with real rows', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await dbApi.ensureUser(db, 100, 'Ali', true, 1);
    await addSession(db, { subject: 'Math', date: '2026-12-01', hour: 22, seconds: 600 });
    const result = await runDailyCron(makeEnv(db), Date.UTC(2025, 11, 1, 20, 30, 0));
    assert.equal(result.sent, 1);
  } finally {
    stub.restore();
  }
});

test('large ranges stay cheap: 90 days of many sessions render quickly', async () => {
  const db = createTestDb();
  for (let day = 0; day < 90; day++) {
    const date = new Date(Date.UTC(2026, 8, 6 + day, 12)).toISOString().slice(0, 10);
    for (let k = 0; k < 8; k++) await addSession(db, { subject: `S${k % 5}`, date, hour: 6 + k, seconds: 1200 + k * 60 });
  }
  const start = performance.now();
  const report = await buildPreviewReportForEndDate(makeEnv(db), 100, '2026-12-04', 90, localMs('2026-12-04', 20));
  const html = renderReportHtml(report);
  const elapsed = performance.now() - start;
  assert.equal(embeddedData(html).daily.length, 90);
  assert.ok(elapsed < 1000, `took ${elapsed}ms`);
});
