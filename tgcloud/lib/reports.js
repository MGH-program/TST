// Personal and group reports, HTML generation and the midnight cron job.

import { sendMessage, sendRichMessage, sendDocument } from './telegram.js';
import * as dbApi from './database.js';
import { splitTimersAtBoundary } from './timer.js';
import { buildReportHtml } from './report-html.js';
import { buildReportData, dayLabel, jalaliRangeLabel, saturdayWeekStartDate, shiftDate } from './report-data.js';
import {
  toPersianDigits,
  formatDurationPersian,
  escapeHtml,
  localDateStr,
  localTimeStr,
  persianWeekday,
  jalaliLongDate,
  lastLocalMidnightUtc,
} from './util.js';

const SUBREQUEST_BUDGET = 46;
const MIN_BUDGET_PER_USER = 6;
const MAX_REPORTS_PER_RUN = 10;
const MAX_REPORT_DAYS = 90;

export function computeDailyStats(sessionRows) {
  const byNorm = new Map();
  let totalSeconds = 0;
  let sessionCount = 0;
  for (const row of sessionRows) {
    const key = row.norm_name || row.subject_name;
    const entry = byNorm.get(key) || { name: row.subject_name, seconds: 0, count: 0 };
    entry.seconds += Number(row.duration_s) || 0;
    entry.count += 1;
    byNorm.set(key, entry);
    totalSeconds += Number(row.duration_s) || 0;
    sessionCount += 1;
  }
  const rows = [...byNorm.values()].sort((a, b) => b.seconds - a.seconds);
  return { totalSeconds, sessionCount, rows, top: rows[0] || null };
}

export async function computeStatsForDate(db, userId, studyDate) {
  return computeDailyStats(await dbApi.listSessionsForDate(db, userId, studyDate));
}

export async function computeStatsForRange(db, userId, startDate, endDate) {
  return computeDailyStats(await dbApi.listSessionsForRange(db, userId, startDate, endDate));
}

function dateMeta(dateStr, timeZone) {
  const [year, month, day] = dateStr.split('-').map(Number);
  const noonUtc = Date.UTC(year, month - 1, day, 12);
  return {
    dateStr,
    weekday: persianWeekday(noonUtc, timeZone),
    jalali: jalaliLongDate(noonUtc, timeZone),
  };
}

function dateLabel(dateStr, timeZone) {
  const meta = dateMeta(dateStr, timeZone);
  return `${meta.weekday} ${meta.jalali}`;
}

function dailySeriesFromRows(rows, startDate, endDate, timeZone, maxDays = 14) {
  const totals = new Map();
  for (const row of rows) totals.set(row.study_date, (totals.get(row.study_date) || 0) + Number(row.duration_s || 0));
  const allDates = [];
  for (let d = startDate; d <= endDate; d = shiftDate(d, 1)) allDates.push(d);
  return allDates.slice(-maxDays).map((date) => {
    return { date, label: dayLabel(date), seconds: totals.get(date) || 0 };
  });
}

function buildSummaryText(title, subtitle, stats, avg7Seconds, rangeAverageSeconds) {
  const lines = [
    `📊 <b>${escapeHtml(title)}</b>`,
    escapeHtml(subtitle),
    '',
    `⏱ مجموع مطالعه: <b>${formatDurationPersian(stats.totalSeconds)}</b>`,
    `📈 میانگین روزانه ۷ روز اخیر: <b>${formatDurationPersian(avg7Seconds)}</b>`,
  ];
  if (rangeAverageSeconds) lines.push(`📅 میانگین روزانه این بازه: <b>${formatDurationPersian(rangeAverageSeconds)}</b>`);
  lines.push(`🧾 تعداد جلسات: ${toPersianDigits(stats.sessionCount)}`, '', '📚 <b>تفکیک درس‌ها:</b>');
  if (stats.rows.length) {
    for (const row of stats.rows.slice(0, 12)) lines.push(`• ${escapeHtml(row.name)} — ${formatDurationPersian(row.seconds)}`);
  } else {
    lines.push('• مطالعه‌ای ثبت نشده است.');
  }
  return lines.join('\n');
}

function rangeSubtitle(startDate, endDate, timeZone) {
  if (startDate === endDate) return dateLabel(endDate, timeZone);
  return `از ${dateLabel(startDate, timeZone)} تا ${dateLabel(endDate, timeZone)}`;
}

// Period line under the HTML title, in the reference's format:
// "۷ تا ۱۳ آذر ۱۴۰۵ · ۷ روز اخیر" (or the weekday + date for a one-day report).
function periodLabel(startDate, endDate, timeZone) {
  if (startDate === endDate) return `${dateLabel(endDate, timeZone)} · گزارش روزانه`;
  const days = Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000) + 1;
  return `${jalaliRangeLabel(startDate, endDate)} · ${toPersianDigits(days)} روز اخیر`;
}

// `rows` are the sessions of the report period and `sevenRows` the sessions of
// the 7 days ending at endDate; both carry started_at/ended_at for the hourly chart.
function makeHtmlReport({ title, startDate, endDate, timeZone, stats, avg7Seconds, rangeAverageSeconds, dailySeries, activeLine, groupData, rows, sevenRows, calendarRows }) {
  const subtitle = rangeSubtitle(startDate, endDate, timeZone);
  const htmlData = {
    ...buildReportData({
      title,
      periodLabel: periodLabel(startDate, endDate, timeZone),
      startDate,
      endDate,
      timeZone,
      rows,
      sevenRows,
      calendarRows,
    }),
    activeLine,
    groupData,
  };
  const filename = `study-report-${startDate}-${endDate}.html`;
  const caption = `📊 ${title} · ${subtitle}`;
  const summary = buildSummaryText(title, subtitle, stats, avg7Seconds, rangeAverageSeconds);
  return {
    html: null,
    htmlData,
    filename,
    caption,
    summary,
    subtitle,
    title,
    stats,
    avg7Seconds,
    rangeAverageSeconds,
    dailySeries,
    activeLine,
    groupData,
    startDate,
    endDate,
  };
}

// The standalone HTML is deliberately rendered only after the user presses
// the report button, not when the normal report message is first sent.
export function renderReportHtml(report, themePreferences = undefined) {
  return buildReportHtml({ ...report.htmlData, themePreferences });
}

function richTable(headers, rows) {
  const head = `<tr>${headers.map((value) => `<th>${escapeHtml(value)}</th>`).join('')}</tr>`;
  const body = rows.length
    ? rows.map((row) => `<tr>${row.map((value) => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${headers.length}">موردی برای نمایش وجود ندارد.</td></tr>`;
  return `<table bordered compact>${head}${body}</table>`;
}

export function buildRichReportMessage(report, callbackData) {
  const metricRows = [
    ['مجموع مطالعه', formatDurationPersian(report.stats.totalSeconds)],
    ['میانگین روزانه ۷ روز اخیر', formatDurationPersian(report.avg7Seconds)],
    ['تعداد جلسات', toPersianDigits(report.stats.sessionCount)],
  ];
  if (report.rangeAverageSeconds !== undefined && report.rangeAverageSeconds !== null) {
    metricRows.push(['میانگین روزانه این بازه', formatDurationPersian(report.rangeAverageSeconds)]);
  }

  const subjectRows = report.stats.rows.map((row) => [
    row.name,
    formatDurationPersian(row.seconds),
    toPersianDigits(row.count),
  ]);

  const sections = [
    `<h1>${escapeHtml(report.title)}</h1>`,
    `<p>${escapeHtml(report.subtitle)}</p>`,
    '<h2>آمار کلی</h2>',
    richTable(['شاخص', 'مقدار'], metricRows),
    '<h2>تفکیک دروس</h2>',
    richTable(['درس', 'مدت مطالعه', 'جلسات'], subjectRows),
  ];

  if (report.activeLine) {
    sections.push(`<p>${escapeHtml(report.activeLine)}</p>`);
  }

  if (report.dailySeries?.length > 1) {
    sections.push(
      '<h2>روند روزانه</h2>',
      richTable(
        ['روز', 'مدت مطالعه'],
        report.dailySeries.map((item) => [item.label, formatDurationPersian(item.seconds)]),
      ),
    );
  }

  if (report.groupData) {
    sections.push(
      '<h2>رتبه‌بندی اعضا</h2>',
      richTable(
        ['رتبه', 'عضو', 'مجموع مطالعه', 'جلسات'],
        report.groupData.people.slice(0, 50).map((person, index) => [
          toPersianDigits(index + 1),
          person.name,
          formatDurationPersian(person.totalSeconds),
          toPersianDigits(person.sessionCount),
        ]),
      ),
      '<h2>رتبه‌بندی درس‌به‌درس</h2>',
    );

    if (report.groupData.subjectRankings.length) {
      const visibleSubjects = report.groupData.subjectRankings.slice(0, 8);
      for (const subject of visibleSubjects) {
        const rows = subject.people.slice(0, 10).map((person, index) => [
          toPersianDigits(index + 1),
          person.name,
          formatDurationPersian(person.seconds),
        ]);
        sections.push(
          `<details><summary>${escapeHtml(subject.name)} — ۱۰ رتبه اول</summary>${richTable(['رتبه', 'عضو', 'مدت مطالعه'], rows)}</details>`,
        );
      }
      const hasTruncatedSubjectMembers = visibleSubjects.some((subject) => subject.people.length > 10);
      if (report.groupData.subjectRankings.length > visibleSubjects.length ||
          hasTruncatedSubjectMembers || report.groupData.people.length > 50) {
        sections.push('<p>برای مشاهده رتبه‌بندی کامل همه درس‌ها و اعضا، گزارش مصور HTML را دریافت کن.</p>');
      }
    } else {
      sections.push('<ul><li>هنوز مطالعه‌ای در این بازه ثبت نشده است.</li></ul>');
    }
  }

  const insights = [];
  if (report.stats.top) {
    insights.push(`بیشترین زمان مطالعه مربوط به درس ${report.stats.top.name} است.`);
  }
  if (report.stats.totalSeconds === 0) {
    insights.push('در این بازه مطالعه‌ای ثبت نشده است.');
  }
  if (report.groupData?.people?.length) {
    insights.push(`تعداد اعضای دارای مطالعه: ${toPersianDigits(report.groupData.people.length)} نفر.`);
  }
  if (insights.length) {
    sections.push('<h2>جمع‌بندی</h2>', `<ul>${insights.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`);
  }

  sections.push(
    `<tg-button-row align="center"><tg-button type="callback_data" style="primary" data="${escapeHtml(callbackData)}">دریافت گزارش مصور HTML</tg-button></tg-button-row>`,
  );
  return sections.join('');
}

export async function sendReportToChat(env, chatId, report, callbackData) {
  const richHtml = buildRichReportMessage(report, callbackData);
  try {
    await sendRichMessage(env, chatId, richHtml);
    return { richSent: true, fallbackSent: false };
  } catch (err) {
    console.error(`Rich report delivery failed for chat ${chatId}: ${err.message}`);
    const replyMarkup = {
      inline_keyboard: [[{
        text: 'دریافت گزارش مصور HTML',
        callback_data: callbackData,
      }]],
    };
    await sendMessage(env, chatId, report.summary, replyMarkup);
    return { richSent: false, fallbackSent: true };
  }
}

export async function deliverHtmlReportToChat(env, chatId, report, themePreferences = undefined) {
  await sendDocument(
    env,
    chatId,
    renderReportHtml(report, themePreferences),
    report.filename,
    report.caption,
    'text/html; charset=utf-8',
  );
}

export async function buildPreviewReportForEndDate(env, userId, endDate, days = 1, nowMs = Date.now()) {
  const timeZone = env.DEFAULT_TIME_ZONE || 'Asia/Tehran';
  const startDate = shiftDate(endDate, -(days - 1));
  const sevenStart = shiftDate(endDate, -6);
  const calendarAnchorStart = days === 1 ? sevenStart : startDate;
  const calendarStart = days < 30 ? saturdayWeekStartDate(calendarAnchorStart) : calendarAnchorStart;
  const queryStart = calendarStart < sevenStart ? calendarStart : sevenStart;
  const fetchedRows = await dbApi.listSessionsForRange(env.DB, userId, queryStart, endDate);
  const rangeRows = fetchedRows.filter((row) => row.study_date >= startDate);
  const sevenRows = fetchedRows.filter((row) => row.study_date >= sevenStart);
  const calendarRows = fetchedRows.filter((row) => row.study_date >= calendarStart);
  const stats = computeDailyStats(rangeRows);
  const sevenStats = computeDailyStats(sevenRows);
  const avg7Seconds = Math.round(sevenStats.totalSeconds / 7);
  const rangeAverageSeconds = Math.round(stats.totalSeconds / days);
  let activeLine = null;
  if (localDateStr(nowMs, timeZone) === endDate) {
    const timer = await dbApi.getActiveTimer(env.DB, userId);
    if (timer) {
      const elapsedS = Math.floor((nowMs - timer.started_at) / 1000);
      activeLine = `در حال مطالعه: ${timer.subject_name} — از ساعت ${localTimeStr(timer.started_at, timeZone)} (${formatDurationPersian(elapsedS)} تا کنون)`;
    }
  }
  return makeHtmlReport({
    title: days === 1 ? 'گزارش مطالعه روزانه' : `گزارش ${toPersianDigits(days)} روز گذشته`,
    startDate,
    endDate,
    timeZone,
    stats,
    avg7Seconds,
    rangeAverageSeconds,
    dailySeries: dailySeriesFromRows(rangeRows, startDate, endDate, timeZone),
    activeLine,
    rows: rangeRows,
    sevenRows,
    calendarRows,
  });
}

export async function buildPreviewReport(env, userId, nowMs = Date.now(), days = 1) {
  const timeZone = env.DEFAULT_TIME_ZONE || 'Asia/Tehran';
  return buildPreviewReportForEndDate(env, userId, localDateStr(nowMs, timeZone), days, nowMs);
}

// Rebuild the previous-day personal report when its HTML button is pressed.
// This keeps the scheduled report lightweight and avoids storing report files.
export async function buildDailyReportForDate(env, userId, reportDate) {
  const timeZone = env.DEFAULT_TIME_ZONE || 'Asia/Tehran';
  const sevenStart = shiftDate(reportDate, -6);
  const calendarStart = saturdayWeekStartDate(sevenStart);
  const calendarRows = await dbApi.listSessionsForRange(env.DB, userId, calendarStart, reportDate);
  const sevenRows = calendarRows.filter((row) => row.study_date >= sevenStart);
  const dayRows = calendarRows.filter((row) => row.study_date === reportDate);
  const stats = computeDailyStats(dayRows);
  const avg7Seconds = Math.round(computeDailyStats(sevenRows).totalSeconds / 7);
  return makeHtmlReport({
    title: 'گزارش مطالعه روزانه',
    startDate: reportDate,
    endDate: reportDate,
    timeZone,
    stats,
    avg7Seconds,
    rangeAverageSeconds: stats.totalSeconds,
    dailySeries: dailySeriesFromRows(sevenRows, sevenStart, reportDate, timeZone),
    rows: dayRows,
    sevenRows,
    calendarRows,
  });
}

function aggregateGroupRows(rows) {
  const peopleMap = new Map();
  const subjectMap = new Map();
  let totalSeconds = 0;
  let sessionCount = 0;
  for (const row of rows) {
    const id = String(row.telegram_id);
    const person = peopleMap.get(id) || {
      telegramId: row.telegram_id,
      name: row.first_name || `کاربر ${row.telegram_id}`,
      totalSeconds: 0,
      sessionCount: 0,
      subjects: new Map(),
    };
    const seconds = Number(row.duration_s) || 0;
    person.totalSeconds += seconds;
    person.sessionCount += 1;
    person.subjects.set(row.norm_name, (person.subjects.get(row.norm_name) || 0) + seconds);
    peopleMap.set(id, person);

    const subject = subjectMap.get(row.norm_name) || { name: row.subject_name, seconds: 0, count: 0 };
    subject.seconds += seconds;
    subject.count += 1;
    subjectMap.set(row.norm_name, subject);
    totalSeconds += seconds;
    sessionCount += 1;
  }
  const people = [...peopleMap.values()].sort((a, b) => b.totalSeconds - a.totalSeconds);
  const subjectRows = [...subjectMap.values()].sort((a, b) => b.seconds - a.seconds);
  const stats = {
    totalSeconds,
    sessionCount,
    rows: subjectRows,
    top: subjectRows[0] || null,
  };
  const subjectRankings = [...subjectMap.entries()]
    .sort((a, b) => b[1].seconds - a[1].seconds)
    .map(([normName, subject]) => ({
      name: subject.name,
      people: peopleMap.size
        ? [...peopleMap.values()]
            .map((person) => ({ name: person.name, seconds: person.subjects.get(normName) || 0 }))
            .filter((person) => person.seconds > 0)
            .sort((a, b) => b.seconds - a.seconds)
        : [],
    }));
  return {
    stats,
    groupData: {
      people: people.map(({ name, totalSeconds, sessionCount }) => ({ name, totalSeconds, sessionCount })),
      subjectRankings,
    },
  };
}

export async function buildGroupReportForEndDate(env, chatId, endDate, days = 7) {
  const timeZone = env.DEFAULT_TIME_ZONE || 'Asia/Tehran';
  const startDate = shiftDate(endDate, -(days - 1));
  const sevenStart = shiftDate(endDate, -6);
  const calendarAnchorStart = days === 1 ? sevenStart : startDate;
  const calendarStart = days < 30 ? saturdayWeekStartDate(calendarAnchorStart) : calendarAnchorStart;
  const queryStart = calendarStart < sevenStart ? calendarStart : sevenStart;
  const fetchedRows = await dbApi.listGroupSessionsForRange(env.DB, chatId, queryStart, endDate);
  const rangeRows = fetchedRows.filter((row) => row.study_date >= startDate);
  const sevenRows = fetchedRows.filter((row) => row.study_date >= sevenStart);
  const calendarRows = fetchedRows.filter((row) => row.study_date >= calendarStart);
  const { stats, groupData } = aggregateGroupRows(rangeRows);
  const avg7Seconds = Math.round(sevenRows.reduce((sum, row) => sum + Number(row.duration_s || 0), 0) / 7);
  const rangeAverageSeconds = Math.round(stats.totalSeconds / days);
  return makeHtmlReport({
    title: `گزارش گروهی ${toPersianDigits(days)} روز گذشته`,
    startDate,
    endDate,
    timeZone,
    stats,
    avg7Seconds,
    rangeAverageSeconds,
    dailySeries: dailySeriesFromRows(rangeRows, startDate, endDate, timeZone),
    groupData,
    rows: rangeRows,
    sevenRows,
    calendarRows,
  });
}

export async function buildGroupReport(env, chatId, nowMs = Date.now(), days = 7) {
  const timeZone = env.DEFAULT_TIME_ZONE || 'Asia/Tehran';
  return buildGroupReportForEndDate(env, chatId, localDateStr(nowMs, timeZone), days);
}

// `rows` (the report day's sessions) and `sevenRows` (the 7 days ending that
// day) feed the HTML charts. Callers that only have aggregated stats may omit
// them; the report then falls back to one synthetic row per subject.
export async function sendReportToUser(env, user, reportMeta, stats, avg7Seconds = 0, dailySeries = [], rows = null, sevenRows = null, calendarRows = null) {
  const dayRows = rows || stats.rows.map((row) => ({
    subject_name: row.name,
    norm_name: row.name,
    duration_s: row.seconds,
    study_date: reportMeta.dateStr,
  }));
  const effectiveSevenRows = sevenRows || dayRows;
  const sevenStart = shiftDate(reportMeta.dateStr, -6);
  const effectiveCalendarRows = calendarRows || await dbApi.listSessionsForRange(
    env.DB,
    user.telegram_id,
    saturdayWeekStartDate(sevenStart),
    reportMeta.dateStr,
  );
  const report = makeHtmlReport({
    title: 'گزارش مطالعه روزانه',
    startDate: reportMeta.dateStr,
    endDate: reportMeta.dateStr,
    timeZone: env.DEFAULT_TIME_ZONE || 'Asia/Tehran',
    stats,
    avg7Seconds,
    rangeAverageSeconds: stats.totalSeconds,
    dailySeries,
    rows: dayRows,
    sevenRows: effectiveSevenRows,
    calendarRows: effectiveCalendarRows,
  });
  await sendReportToChat(env, user.telegram_id, report, `html:d:${reportMeta.dateStr}`);
  return 1;
}

export async function runDailyCron(env, scheduledTimeMs = Date.now()) {
  const timeZone = env.DEFAULT_TIME_ZONE || 'Asia/Tehran';
  const boundaryMs = lastLocalMidnightUtc(scheduledTimeMs, timeZone);
  const reportDate = localDateStr(boundaryMs - 1000, timeZone);
  const reportMeta = { ...dateMeta(reportDate, timeZone) };
  const splitCount = await splitTimersAtBoundary(env.DB, boundaryMs, reportDate);
  const users = await dbApi.listUsersForReports(env.DB);
  let budget = SUBREQUEST_BUDGET;
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const user of users) {
    if (sent >= MAX_REPORTS_PER_RUN || budget < MIN_BUDGET_PER_USER) {
      skipped = users.length - sent - failed;
      break;
    }
    const claimed = await dbApi.claimDailyReport(env.DB, user.telegram_id, reportDate, Date.now());
    budget -= 1;
    if (!claimed) continue;
    try {
      const sevenStart = shiftDate(reportDate, -6);
      const calendarStart = saturdayWeekStartDate(sevenStart);
      const calendarRows = await dbApi.listSessionsForRange(env.DB, user.telegram_id, calendarStart, reportDate);
      budget -= 1;
      const sevenRows = calendarRows.filter((row) => row.study_date >= sevenStart);
      const dayRows = sevenRows.filter((row) => row.study_date === reportDate);
      const stats = computeDailyStats(dayRows);
      const avg7Seconds = Math.round(computeDailyStats(sevenRows).totalSeconds / 7);
      const series = dailySeriesFromRows(sevenRows, sevenStart, reportDate, timeZone);
      const used = await sendReportToUser(env, user, reportMeta, stats, avg7Seconds, series, dayRows, sevenRows, calendarRows);
      budget -= used;
      sent += 1;
    } catch (err) {
      console.error(`daily report failed for user ${user.telegram_id}: ${err.message}`);
      await dbApi.unclaimDailyReport(env.DB, user.telegram_id, reportDate);
      failed += 1;
    }
  }

  await dbApi.cleanupProcessedUpdates(env.DB, Date.now() - 7 * 24 * 3600 * 1000);
  console.log(
    `[cron] date=${reportDate} boundary=${new Date(boundaryMs).toISOString()} ` +
      `users=${users.length} sent=${sent} failed=${failed} skipped=${skipped} timersSplit=${splitCount}`,
  );
  return { reportDate, sent, failed, skipped, splitCount };
}

export function validateReportDays(raw, fallback = 7) {
  if (raw === '') return fallback;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const days = Number(raw);
  return Number.isInteger(days) && days >= 1 && days <= MAX_REPORT_DAYS ? days : null;
}
