// Tests for the timer engine, timezone math, reports and chart generation.
// These tests run the real code against an in-memory SQLite database using
// the same SQL as Cloudflare D1.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createTestDb,
  installFetchStub,
  makeEnv,
  TZ,
  T_BEFORE,
  T_MIDNIGHT,
  T_AFTER,
} from './helpers.js';

import {
  normalizeSubjectName,
  lastLocalMidnightUtc,
  localDateStr,
  gregorianToJalali,
  jalaliLongDate,
  formatDurationPersian,
  toPersianDigits,
} from '../src/util.js';
import { startStudyTimer, stopStudyTimer, splitTimersAtBoundary, NO_SUBJECT_LABEL } from '../src/timer.js';
import * as dbApi from '../src/database.js';
import { computeDailyStats, computeStatsForDate, computeStatsForRange, runDailyCron, sendReportToUser, buildGroupReport, buildRichReportMessage, renderReportHtml, sendReportToChat, validateReportDays } from '../src/reports.js';
import { buildReportHtml } from '../src/report-html.js';

// ---------------------------------------------------------------------------
// Subject-name normalization (Persian/English matching)
// ---------------------------------------------------------------------------

test('normalization: Persian/Arabic character variants match', () => {
  assert.equal(normalizeSubjectName('رياضيات'), normalizeSubjectName('ریاضیات')); // ي -> ی
  assert.equal(normalizeSubjectName('كامپیوتر'), normalizeSubjectName('کامپیوتر')); // ك -> ک
  assert.equal(normalizeSubjectName('أملاک'), normalizeSubjectName('املاک')); // أ -> ا
  assert.equal(normalizeSubjectName('زیست‌شناسی'), normalizeSubjectName('زیست شناسی')); // ZWNJ
});

test('normalization: case-insensitive and whitespace-tolerant', () => {
  assert.equal(normalizeSubjectName('Mathematics'), normalizeSubjectName('mathematics'));
  assert.equal(normalizeSubjectName('  GEOMETRY   ' ), normalizeSubjectName('geometry'));
  assert.equal(normalizeSubjectName('علوم   تجربی'), normalizeSubjectName('علوم تجربی'));
  assert.notEqual(normalizeSubjectName('Mathematics'), normalizeSubjectName('Physics'));
});

test('normalization: Persian digits fold to ASCII', () => {
  assert.equal(normalizeSubjectName('پایه ۷'), normalizeSubjectName('پایه 7'));
});

// ---------------------------------------------------------------------------
// Timezone math
// ---------------------------------------------------------------------------

test('lastLocalMidnightUtc maps 20:30 UTC to the Tehran midnight boundary', () => {
  assert.equal(lastLocalMidnightUtc(T_MIDNIGHT, TZ), T_MIDNIGHT);
  assert.equal(lastLocalMidnightUtc(T_MIDNIGHT + 5000, TZ), T_MIDNIGHT); // late fire still exact
  assert.equal(lastLocalMidnightUtc(T_BEFORE, TZ), Date.UTC(2025, 10, 30, 20, 30, 0)); // previous day
});

test('localDateStr splits the day exactly at Tehran midnight', () => {
  assert.equal(localDateStr(T_BEFORE, TZ), '2025-12-01');
  assert.equal(localDateStr(T_MIDNIGHT - 1, TZ), '2025-12-01');
  assert.equal(localDateStr(T_MIDNIGHT, TZ), '2025-12-02');
  assert.equal(localDateStr(T_AFTER, TZ), '2025-12-02');
});

// ---------------------------------------------------------------------------
// Jalali calendar conversion
// ---------------------------------------------------------------------------

test('gregorianToJalali: known dates', () => {
  assert.deepEqual(gregorianToJalali(2025, 3, 21), { jy: 1404, jm: 1, jd: 1 }); // Nowruz 1404
  assert.deepEqual(gregorianToJalali(2024, 3, 20), { jy: 1403, jm: 1, jd: 1 }); // Nowruz 1403 (leap year start)
  assert.deepEqual(gregorianToJalali(2025, 12, 1), { jy: 1404, jm: 9, jd: 10 }); // 10 Azar 1404
  assert.deepEqual(gregorianToJalali(2026, 3, 21), { jy: 1405, jm: 1, jd: 1 }); // Nowruz 1405
});

test('jalaliLongDate renders Persian text', () => {
  const text = jalaliLongDate(Date.UTC(2025, 11, 1, 9, 0, 0), TZ);
  assert.ok(text.includes('آذر'));
  assert.ok(text.includes('۱۴۰۴'));
});

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

test('formatDurationPersian and Persian digits', () => {
  assert.equal(toPersianDigits('12:30'), '۱۲:۳۰');
  assert.equal(formatDurationPersian(900), '۱۵ دقیقه');
  assert.equal(formatDurationPersian(3600), '۱ ساعت');
  assert.equal(formatDurationPersian(3750), '۱ ساعت و ۲ دقیقه');
  assert.equal(formatDurationPersian(45), '۴۵ ثانیه');
});

// ---------------------------------------------------------------------------
// Timer lifecycle
// ---------------------------------------------------------------------------

test('start then stop saves a session with the right duration and date', async () => {
  const db = createTestDb();
  await startStudyTimer(db, 100, 100, null, T_BEFORE, TZ);

  const timer = await dbApi.getActiveTimer(db, 100);
  assert.ok(timer, 'timer row must exist');
  assert.equal(timer.subject_name, NO_SUBJECT_LABEL);
  assert.equal(timer.started_at, T_BEFORE);

  const stopped = await stopStudyTimer(db, 100, T_BEFORE + 15 * 60000, TZ);
  assert.equal(stopped.durationS, 900);

  const sessions = await dbApi.listSessionsForDate(db, 100, '2025-12-01');
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].subject_name, NO_SUBJECT_LABEL);
  assert.equal(sessions[0].duration_s, 900);

  // No active timer left; stopping again is a no-op.
  assert.equal(await dbApi.getActiveTimer(db, 100), null);
  assert.equal(await stopStudyTimer(db, 100, T_AFTER, TZ), null);
});

test('starting a new subject auto-stops and saves the previous timer', async () => {
  const db = createTestDb();
  const mathId = await dbApi.insertSubject(db, 100, 'Mathematics', 'mathematics', T_BEFORE);
  const physicsId = await dbApi.insertSubject(db, 100, 'Physics', 'physics', T_BEFORE);

  await startStudyTimer(db, 100, 100, { id: mathId, name: 'Mathematics', norm_name: 'mathematics' }, T_BEFORE, TZ);
  await startStudyTimer(db, 100, 100, { id: physicsId, name: 'Physics', norm_name: 'physics' }, T_BEFORE + 10 * 60000, TZ);

  // Previous session saved with 10 minutes
  const sessions = await dbApi.listSessionsForDate(db, 100, '2025-12-01');
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].subject_name, 'Mathematics');
  assert.equal(sessions[0].duration_s, 600);

  // Active timer is now Physics
  const timer = await dbApi.getActiveTimer(db, 100);
  assert.equal(timer.subject_name, 'Physics');
});

test('timers are independent per user', async () => {
  const db = createTestDb();
  const mathId = await dbApi.insertSubject(db, 100, 'Mathematics', 'mathematics', T_BEFORE);

  await startStudyTimer(db, 100, 100, { id: mathId, name: 'Mathematics', norm_name: 'mathematics' }, T_BEFORE, TZ);
  await startStudyTimer(db, 200, 200, null, T_BEFORE + 5 * 60000, TZ);

  // User 100 stops; user 200 keeps running with its own subject/duration.
  const stopped = await stopStudyTimer(db, 100, T_BEFORE + 15 * 60000, TZ);
  assert.equal(stopped.durationS, 900);

  const timer200 = await dbApi.getActiveTimer(db, 200);
  assert.ok(timer200);
  assert.equal(timer200.subject_name, NO_SUBJECT_LABEL);
  assert.equal(timer200.started_at, T_BEFORE + 5 * 60000);

  const stopped200 = await stopStudyTimer(db, 200, T_BEFORE + 25 * 60000, TZ);
  assert.equal(stopped200.durationS, 1200);
});

test('unspecified subject uses the default label', async () => {
  const db = createTestDb();
  await startStudyTimer(db, 100, 100, null, T_BEFORE, TZ);
  const stopped = await stopStudyTimer(db, 100, T_BEFORE + 60000, TZ);
  assert.equal(stopped.timer.subject_name, NO_SUBJECT_LABEL);
  const sessions = await dbApi.listSessionsForDate(db, 100, '2025-12-01');
  assert.equal(sessions[0].norm_name, normalizeSubjectName(NO_SUBJECT_LABEL));
});

// ---------------------------------------------------------------------------
// Midnight handling
// ---------------------------------------------------------------------------

test('cron split: 23:45 -> 00:15 becomes 15 min yesterday + 15 min today, timer continues', async () => {
  const db = createTestDb();
  const mathId = await dbApi.insertSubject(db, 100, 'Mathematics', 'mathematics', T_BEFORE);

  // Start at 23:45 Tehran on Dec 1.
  await startStudyTimer(db, 100, 100, { id: mathId, name: 'Mathematics', norm_name: 'mathematics' }, T_BEFORE, TZ);

  // Cron at midnight: split at the boundary.
  const split = await splitTimersAtBoundary(db, T_MIDNIGHT, '2025-12-01');
  assert.equal(split, 1);

  // Part 1 belongs to the previous day.
  const day1 = await dbApi.listSessionsForDate(db, 100, '2025-12-01');
  assert.equal(day1.length, 1);
  assert.equal(day1[0].duration_s, 900); // 15 minutes

  // Timer continues from the boundary with the same subject.
  const timer = await dbApi.getActiveTimer(db, 100);
  assert.ok(timer);
  assert.equal(timer.started_at, T_MIDNIGHT);
  assert.equal(timer.subject_name, 'Mathematics');

  // User stops at 00:15 Tehran (Dec 2).
  const stopped = await stopStudyTimer(db, 100, T_AFTER, TZ);
  assert.equal(stopped.durationS, 900); // 15 minutes

  const day2 = await dbApi.listSessionsForDate(db, 100, '2025-12-02');
  assert.equal(day2.length, 1);
  assert.equal(day2[0].duration_s, 900);
});

test('cron split is idempotent when the catch-up run repeats', async () => {
  const db = createTestDb();
  await startStudyTimer(db, 100, 100, null, T_BEFORE, TZ);
  await splitTimersAtBoundary(db, T_MIDNIGHT, '2025-12-01');
  const splitAgain = await splitTimersAtBoundary(db, T_MIDNIGHT, '2025-12-01');
  assert.equal(splitAgain, 0);

  const day1 = await dbApi.listSessionsForDate(db, 100, '2025-12-01');
  assert.equal(day1.length, 1, 'no duplicate split rows');
});

test('midnight split recovers safely when the session insert succeeds but timer update fails', async () => {
  const db = createTestDb();
  await startStudyTimer(db, 100, 100, null, T_BEFORE, TZ);
  let failNextUpdate = true;
  const flakyDb = {
    prepare(sql) {
      const statement = db.prepare(sql);
      if (/^\s*UPDATE active_timers SET started_at/i.test(sql)) {
        return {
          bind(...params) {
            const bound = statement.bind(...params);
            return {
              async run() {
                if (failNextUpdate) {
                  failNextUpdate = false;
                  throw new Error('simulated interruption after session insert');
                }
                return bound.run();
              },
            };
          },
        };
      }
      return statement;
    },
  };

  await assert.rejects(splitTimersAtBoundary(flakyDb, T_MIDNIGHT, '2025-12-01'), /simulated interruption/);
  assert.equal((await dbApi.listSessionsForDate(db, 100, '2025-12-01')).length, 1);
  assert.equal((await dbApi.getActiveTimer(db, 100)).started_at, T_BEFORE);

  await splitTimersAtBoundary(db, T_MIDNIGHT, '2025-12-01');
  assert.equal((await dbApi.listSessionsForDate(db, 100, '2025-12-01')).length, 1, 'retry must not duplicate the split session');
  assert.equal((await dbApi.getActiveTimer(db, 100)).started_at, T_MIDNIGHT);
});

test('stopping a cross-midnight session without cron still splits by day', async () => {
  const db = createTestDb();
  await startStudyTimer(db, 100, 100, null, T_BEFORE, TZ);
  // Cron never ran; stop at 00:15 Tehran.
  const stopped = await stopStudyTimer(db, 100, T_AFTER, TZ);
  assert.equal(stopped.durationS, 1800);

  const day1 = await dbApi.listSessionsForDate(db, 100, '2025-12-01');
  const day2 = await dbApi.listSessionsForDate(db, 100, '2025-12-02');
  assert.equal(day1[0].duration_s, 900);
  assert.equal(day2[0].duration_s, 900);
});

// ---------------------------------------------------------------------------
// Reports: statistics, HTML charts, group rankings and delivery
// ---------------------------------------------------------------------------

test('computeDailyStats aggregates by subject and finds the top subject', () => {
  const rows = [
    { subject_name: 'Mathematics', norm_name: 'mathematics', duration_s: 3600 },
    { subject_name: 'Physics', norm_name: 'physics', duration_s: 1800 },
    { subject_name: 'Mathematics', norm_name: 'mathematics', duration_s: 600 },
    { subject_name: NO_SUBJECT_LABEL, norm_name: 'بدون درس مشخص', duration_s: 300 },
  ];
  const stats = computeDailyStats(rows);
  assert.equal(stats.totalSeconds, 6300);
  assert.equal(stats.sessionCount, 4);
  assert.equal(stats.rows.length, 3);
  assert.equal(stats.top.name, 'Mathematics');
  assert.equal(stats.rows[0].seconds, 4200);
});

test('computeStatsForDate and range read historical sessions', async () => {
  const db = createTestDb();
  await dbApi.insertSession(db, {
    userId: 100, subjectId: null, subjectName: 'Mathematics', normName: 'mathematics',
    startedAt: T_BEFORE, endedAt: T_BEFORE + 600000, durationS: 600, studyDate: '2025-12-01', createdAt: T_AFTER,
    chatId: -500,
  });
  await dbApi.insertSession(db, {
    userId: 100, subjectId: null, subjectName: 'Physics', normName: 'physics',
    startedAt: T_AFTER, endedAt: T_AFTER + 600000, durationS: 900, studyDate: '2025-12-02', createdAt: T_AFTER,
    chatId: -500,
  });
  assert.equal((await computeStatsForDate(db, 100, '2025-12-01')).totalSeconds, 600);
  assert.equal((await computeStatsForDate(db, 100, '2025-12-03')).totalSeconds, 0);
  assert.equal((await computeStatsForRange(db, 100, '2025-12-01', '2025-12-02')).totalSeconds, 1500);
});

test('daily report claim is idempotent', async () => {
  const db = createTestDb();
  assert.equal(await dbApi.claimDailyReport(db, 100, '2025-12-01', T_MIDNIGHT), true);
  assert.equal(await dbApi.claimDailyReport(db, 100, '2025-12-01', T_MIDNIGHT), false);
  assert.equal(await dbApi.unclaimDailyReport(db, 100, '2025-12-01'), true);
  assert.equal(await dbApi.claimDailyReport(db, 100, '2025-12-01', T_MIDNIGHT), true);
});

test('HTML report uses the reference design, dark mode and Vazirmatn', () => {
  const html = buildReportHtml({
    title: 'گزارش مطالعه روزانه',
    periodLabel: 'دوشنبه ۱۰ آذر ۱۴۰۴ · گزارش روزانه',
    sessions: 2,
    recentSevenDays: [0, 0, 0, 0, 0, 0, 5400],
    subjects: [
      { name: 'Mathematics', seconds: 3600, color: 'var(--s1)' },
      { name: 'Physics', seconds: 1800, color: 'var(--s2)' },
    ],
    dailySubjects: [{ label: '۱۰ آذر', values: [3600, 1800] }],
    hourlySeconds: [0, 0, 0, 0, 0, 0, 0, 0, 3600, 1800, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    daily: [{ label: '۱۰ آذر', seconds: 5400 }],
  });
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('گزارش مطالعه روزانه'));
  assert.ok(html.includes('Mathematics') && html.includes('Physics'));
  assert.ok(html.includes('میانگین مطالعه روزانه · ۷ روز اخیر'));
  assert.ok(html.includes('تحلیل نمودارها'));
  assert.ok(html.includes('id="subjectDonut"') && html.includes('id="hourChart"') && html.includes('id="combinedChart"') && html.includes('id="combinedLegend"'));
  assert.ok(html.includes('class="panel rhythm-panel"'));
  assert.ok(html.includes('id="studyCalendar"'));
  assert.ok(html.includes('function renderRhythmCalendar()'));
  assert.ok(!html.includes('id="trendChart"') && !html.includes('id="areaChart"'));
  assert.match(html, /name="color-scheme" content="dark"/);
  assert.match(html, /--bg:#101318/);
  assert.match(html, /--panel-shadow:4px 4px 0/);
  assert.doesNotMatch(html, /prefers-color-scheme|color-scheme:light|@media print/);
  assert.match(html, /fonts\.googleapis\.com\/css2\?family=Vazirmatn/);
  assert.match(html, /fonts\.gstatic\.com/);
  // Server-filled text (visible before/without the script): 1 h 30 min total.
  assert.ok(html.includes('<strong id="totalStudy">۱ ساعت و ۳۰ دقیقه</strong>'));
});

test('group HTML report adds ranking tables and the running-timer line in the same design', () => {
  const stats = computeDailyStats([
    { subject_name: 'Mathematics', norm_name: 'mathematics', duration_s: 1800 },
    { subject_name: 'Physics', norm_name: 'physics', duration_s: 900 },
  ]);
  const html = buildReportHtml({
    title: 'گزارش گروهی',
    periodLabel: '۱۰ آذر',
    sessions: stats.sessionCount,
    subjects: stats.rows.map((r, i) => ({ name: r.name, seconds: r.seconds, color: `var(--s${i + 1})` })),
    daily: [{ label: '۱۰ آذر', seconds: 2700 }],
    activeLine: 'یک جلسه در حال اجراست.',
    groupData: {
      people: [{ name: 'Student A', totalSeconds: 1800, sessionCount: 2 }],
      subjectRankings: [{ name: 'Mathematics', people: [{ name: 'Student A', seconds: 1800 }] }],
    },
  });
  assert.match(html, /class="active-note"/);
  assert.match(html, /رتبه‌بندی مجموع مطالعه/);
  assert.match(html, /رتبه‌بندی درس‌به‌درس/);
  assert.match(html, /class="table-wrap"/);
  assert.match(html, /Student A/);
  assert.doesNotMatch(html, /prefers-color-scheme|@media print/);
});

const REPORT_META = { dateStr: '2025-12-01', weekday: 'دوشنبه', jalali: '۱۰ آذر ۱۴۰۴' };

function twoSubjectStats() {
  return computeDailyStats([
    { subject_name: 'Mathematics', norm_name: 'mathematics', duration_s: 3600 },
    { subject_name: 'Physics', norm_name: 'physics', duration_s: 1800 },
  ]);
}

test('sendReportToUser sends one rich daily message and defers HTML generation', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const used = await sendReportToUser(makeEnv(db), { telegram_id: 100 }, REPORT_META, twoSubjectStats(), 1200, []);
    assert.equal(stub.sent('sendRichMessage').length, 1);
    assert.equal(stub.sent('sendDocument').length, 0);
    assert.equal(used, 1);
    const rich = stub.sent('sendRichMessage')[0].body.rich_message;
    assert.equal(rich.is_rtl, true);
    assert.match(rich.html, /میانگین روزانه ۷ روز اخیر/);
    assert.match(rich.html, /<tg-button-row/);
  } finally {
    stub.restore();
  }
});

test('report day argument is bounded and validated', () => {
  assert.equal(validateReportDays('', 1), 1);
  assert.equal(validateReportDays('7', 7), 7);
  assert.equal(validateReportDays('90', 7), 90);
  assert.equal(validateReportDays('0', 7), null);
  assert.equal(validateReportDays('91', 7), null);
  assert.equal(validateReportDays('abc', 7), null);
});

test('sessions retain the Telegram group ID for future group rankings', async () => {
  const db = createTestDb();
  const subject = { id: null, name: 'Mathematics', norm_name: 'mathematics' };
  await startStudyTimer(db, 100, -500, subject, T_BEFORE, TZ);
  await stopStudyTimer(db, 100, T_BEFORE + 600000, TZ);
  const saved = await db.prepare('SELECT chat_id FROM sessions WHERE user_id = ?').bind(100).first();
  assert.equal(saved.chat_id, -500);
});

test('group report includes only sessions recorded in that group and builds rankings', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await dbApi.ensureUser(db, 100, 'Ali', false, T_BEFORE);
    await dbApi.ensureUser(db, 200, 'Sara', false, T_BEFORE);
    await dbApi.insertSession(db, {
      userId: 100, subjectId: null, subjectName: 'Mathematics', normName: 'mathematics',
      startedAt: T_BEFORE, endedAt: T_BEFORE + 3600000, durationS: 3600,
      studyDate: '2025-12-01', createdAt: T_AFTER, chatId: -500,
    });
    await dbApi.insertSession(db, {
      userId: 200, subjectId: null, subjectName: 'Mathematics', normName: 'mathematics',
      startedAt: T_BEFORE, endedAt: T_BEFORE + 1800000, durationS: 1800,
      studyDate: '2025-12-01', createdAt: T_AFTER, chatId: -500,
    });
    await dbApi.insertSession(db, {
      userId: 200, subjectId: null, subjectName: 'Physics', normName: 'physics',
      startedAt: T_BEFORE, endedAt: T_BEFORE + 7200000, durationS: 7200,
      studyDate: '2025-12-01', createdAt: T_AFTER, chatId: -999,
    });
    const report = await buildGroupReport(makeEnv(db), -500, T_BEFORE, 1);
    const richHtml = buildRichReportMessage(report, 'html:g:1');
    assert.ok(richHtml.includes('Ali'));
    assert.ok(richHtml.includes('Sara'));
    assert.ok(richHtml.includes('رتبه‌بندی اعضا'));
    assert.ok(richHtml.includes('رتبه‌بندی درس‌به‌درس'));
    assert.ok(!richHtml.includes('Physics'));
    assert.ok(!report.html, 'HTML is not rendered until explicitly requested');
    assert.ok(renderReportHtml(report).includes('<!doctype html>'));
    await sendReportToChat(makeEnv(db), -500, report, 'html:g:1');
    assert.equal(stub.sent('sendRichMessage').length, 1);
    assert.equal(stub.sent('sendDocument').length, 0);
  } finally {
    stub.restore();
  }
});

// ---------------------------------------------------------------------------
// Full cron run (integration, with Telegram stubbed)
// ---------------------------------------------------------------------------

test('runDailyCron splits timers and sends one rich report per user', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await dbApi.ensureUser(db, 100, 'Ali', true, T_BEFORE);
    const mathId = await dbApi.insertSubject(db, 100, 'Mathematics', 'mathematics', T_BEFORE);
    await startStudyTimer(db, 100, 100, { id: mathId, name: 'Mathematics', norm_name: 'mathematics' }, T_BEFORE, TZ);

    const result = await runDailyCron(makeEnv(db), T_MIDNIGHT);
    assert.equal(result.reportDate, '2025-12-01');
    assert.equal(result.sent, 1);
    assert.equal(result.splitCount, 1);

    assert.equal(stub.sent('sendRichMessage').length, 1);
    assert.equal(stub.sent('sendDocument').length, 0);
    assert.match(stub.sent('sendRichMessage')[0].body.rich_message.html, /گزارش مطالعه روزانه/);

    // Second run on the same date must not resend anything.
    const second = await runDailyCron(makeEnv(db), T_MIDNIGHT + 1800000);
    assert.equal(second.sent, 0);
    assert.equal(stub.sent('sendRichMessage').length, 1);
    assert.equal(stub.sent('sendDocument').length, 0);
  } finally {
    stub.restore();
  }
});

test('runDailyCron skips users who never started the bot in private chat', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await dbApi.ensureUser(db, 300, 'GroupOnly', false, T_BEFORE); // private_chat = 0
    const result = await runDailyCron(makeEnv(db), T_MIDNIGHT);
    assert.equal(result.sent, 0);
    assert.equal(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});
