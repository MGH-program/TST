// Turns raw session rows into the data object consumed by the HTML report's
// chart script (the `reportData` shape of reference/study-report-final.html).
// Pure functions only: no I/O, so everything here is unit-testable.

import { getOffsetMs, jalaliPartsFromDateStr, toPersianDigits } from './util.js';

// The reference palette defines three subject colours; the project extends it
// to eight (--s4..--s8 in the report CSS). Anything beyond that is merged into
// one "other" series so the donut, legend and stacked area stay readable.
export const MAX_SUBJECT_SERIES = 8;
export const OTHER_SUBJECTS_LABEL = 'سایر درس‌ها';
const OTHER_COLOR = 'var(--s9)';

const HOUR_MS = 3600000;
const DAY_MS = 86400000;

export function shiftDate(dateStr, amount) {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount, 12));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export function dateRange(startDate, endDate) {
  const dates = [];
  for (let d = startDate; d <= endDate; d = shiftDate(d, 1)) dates.push(d);
  return dates;
}

// Saturday-first weekday index: Saturday=0 ... Friday=6. The date strings
// already represent local study dates, so use UTC only to avoid host TZ drift.
export function saturdayFirstWeekdayIndex(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return (new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay() + 1) % 7;
}

// Return the Saturday on or before the supplied local study date.
export function saturdayWeekStartDate(dateStr) {
  return shiftDate(dateStr, -saturdayFirstWeekdayIndex(dateStr));
}

// "۷ آذر" for a "YYYY-MM-DD" local date (the reference's per-day label).
const dayLabelCache = new Map();
export function dayLabel(dateStr) {
  let label = dayLabelCache.get(dateStr);
  if (label === undefined) {
    const { jd, monthName } = jalaliPartsFromDateStr(dateStr);
    label = `${toPersianDigits(jd)} ${monthName}`;
    if (dayLabelCache.size > 1000) dayLabelCache.clear();
    dayLabelCache.set(dateStr, label);
  }
  return label;
}

// "۷ تا ۱۳ آذر ۱۴۰۵" / "۲۸ آبان تا ۴ آذر ۱۴۰۵" / across years with both years.
export function jalaliRangeLabel(startDate, endDate) {
  const a = jalaliPartsFromDateStr(startDate);
  const b = jalaliPartsFromDateStr(endDate);
  const day = (n) => toPersianDigits(n);
  if (startDate === endDate) return `${day(b.jd)} ${b.monthName} ${toPersianDigits(b.jy)}`;
  if (a.jy === b.jy && a.jm === b.jm) return `${day(a.jd)} تا ${day(b.jd)} ${b.monthName} ${toPersianDigits(b.jy)}`;
  if (a.jy === b.jy) return `${day(a.jd)} ${a.monthName} تا ${day(b.jd)} ${b.monthName} ${toPersianDigits(b.jy)}`;
  return `${day(a.jd)} ${a.monthName} ${toPersianDigits(a.jy)} تا ${day(b.jd)} ${b.monthName} ${toPersianDigits(b.jy)}`;
}

// Study seconds per local hour of day (24 buckets). A session is spread over
// the hours it actually covers, proportionally, so the buckets add up to the
// session's stored duration.
export function hourlyDistribution(rows, timeZone) {
  const hours = new Array(24).fill(0);
  // A timezone offset only changes at a DST transition, so it is looked up at
  // UTC-day boundaries; only a day whose two boundaries disagree is resolved
  // hour by hour. This keeps the Intl work (and Workers CPU time) small.
  const boundaryOffsets = new Map();
  const hourOffsets = new Map();
  const boundaryOffset = (dayKey) => {
    let offset = boundaryOffsets.get(dayKey);
    if (offset === undefined) {
      offset = getOffsetMs(dayKey * DAY_MS, timeZone);
      boundaryOffsets.set(dayKey, offset);
    }
    return offset;
  };
  const offsetAt = (ms) => {
    const dayKey = Math.floor(ms / DAY_MS);
    const first = boundaryOffset(dayKey);
    if (first === boundaryOffset(dayKey + 1)) return first;
    const hourKey = Math.floor(ms / HOUR_MS);
    let offset = hourOffsets.get(hourKey);
    if (offset === undefined) {
      offset = getOffsetMs(ms, timeZone);
      hourOffsets.set(hourKey, offset);
    }
    return offset;
  };
  const hourOf = (ms) => {
    const wall = ms + offsetAt(ms);
    return Math.floor((((wall % DAY_MS) + DAY_MS) % DAY_MS) / HOUR_MS);
  };

  for (const row of rows) {
    const durationS = Number(row.duration_s) || 0;
    if (durationS <= 0) continue;
    // Number(null) is 0, so missing timestamps must be rejected explicitly.
    if (row.started_at === null || row.started_at === undefined) continue;
    const startMs = Number(row.started_at);
    const endMs = Number(row.ended_at);
    if (!Number.isFinite(startMs)) continue;
    const span = endMs - startMs;
    if (!Number.isFinite(span) || span <= 0) {
      hours[hourOf(startMs)] += durationS;
      continue;
    }
    let cursor = startMs;
    for (let guard = 0; cursor < endMs && guard < 72; guard++) {
      const offset = offsetAt(cursor);
      const wall = cursor + offset;
      const nextWallBoundary = (Math.floor(wall / HOUR_MS) + 1) * HOUR_MS;
      let next = nextWallBoundary - offset;
      if (!(next > cursor) || next > endMs) next = endMs;
      hours[hourOf(cursor)] += (durationS * (next - cursor)) / span;
      cursor = next;
    }
  }
  return hours.map((value) => Math.round(value));
}

function subjectKey(row) {
  return row.norm_name || row.subject_name;
}

// Subjects ordered by total time (largest first); zero-time subjects dropped.
function aggregateSubjects(rows) {
  const byKey = new Map();
  for (const row of rows) {
    const key = subjectKey(row);
    const entry = byKey.get(key) || { key, name: row.subject_name, seconds: 0 };
    entry.seconds += Number(row.duration_s) || 0;
    byKey.set(key, entry);
  }
  return [...byKey.values()].filter((s) => s.seconds > 0).sort((a, b) => b.seconds - a.seconds);
}

// Colour assignment: the MAX_SUBJECT_SERIES biggest subjects of `rows` get
// --s1.. in rank order, everything else shares one "other" series.
function buildPalette(rows) {
  const ranked = aggregateSubjects(rows);
  const visible = ranked.slice(0, MAX_SUBJECT_SERIES);
  const list = visible.map((subject, index) => ({ key: subject.key, name: subject.name, seconds: subject.seconds, color: `var(--s${index + 1})` }));
  const index = new Map(visible.map((subject, i) => [subject.key, i]));
  let otherIndex = null;
  if (ranked.length > MAX_SUBJECT_SERIES) {
    otherIndex = list.length;
    list.push({ key: null, name: OTHER_SUBJECTS_LABEL, seconds: ranked.slice(MAX_SUBJECT_SERIES).reduce((sum, s) => sum + s.seconds, 0), color: OTHER_COLOR });
  }
  return { list, index, otherIndex };
}

// Per-day totals and per-day/per-series seconds for `dates`, aligned to `palette.list`.
function dailyBreakdown(rows, dates, palette) {
  const dayIndex = new Map(dates.map((date, i) => [date, i]));
  const totals = new Array(dates.length).fill(0);
  const bySubject = dates.map((date) => ({ label: dayLabel(date), values: new Array(palette.list.length).fill(0) }));
  for (const row of rows) {
    const i = dayIndex.get(row.study_date);
    if (i === undefined) continue;
    const seconds = Number(row.duration_s) || 0;
    totals[i] += seconds;
    const key = subjectKey(row);
    const series = palette.index.has(key) ? palette.index.get(key) : palette.otherIndex;
    if (series !== null && seconds > 0) bySubject[i].values[series] += seconds;
  }
  return { totals, bySubject };
}

// Builds the chart data object (the `reportData` shape of the reference):
// { title, periodLabel, sessions, recentSevenDays, subjects, dailySubjects,
//   hourlySeconds, daily } plus, for one-day reports only, trendDays /
// trendSubjects / trendDailySubjects (see below).
//   rows      - sessions inside [startDate, endDate]
//   sevenRows - sessions inside the 7 days ending at endDate (7-day average)
//
// A one-day report has a single point for the trend and stacked-area charts,
// which cannot be drawn as a line/area. For that case those two charts show the
// 7 days ending on the report day (as the previous daily report did), while the
// headline numbers, donut and hourly chart stay on the day itself.
export function buildReportData({ title, periodLabel, startDate, endDate, timeZone, rows, sevenRows, calendarRows }) {
  const dates = dateRange(startDate, endDate);
  const singleDay = dates.length === 1;
  const sevenDates = dateRange(shiftDate(endDate, -6), endDate);

  const palette = buildPalette(singleDay ? sevenRows : rows);
  const period = dailyBreakdown(rows, dates, palette);

  let subjects;
  let dailySubjects;
  if (!singleDay) {
    subjects = palette.list.map(({ name, seconds, color }) => ({ name, seconds, color }));
    dailySubjects = period.bySubject;
  } else {
    // Donut/legend: the day's own subjects, coloured consistently with the 7-day palette.
    const listed = [];
    const positionByKey = new Map();
    let otherSeconds = 0;
    for (const subject of aggregateSubjects(rows)) {
      const i = palette.index.get(subject.key);
      if (i === undefined) {
        otherSeconds += subject.seconds;
      } else {
        positionByKey.set(subject.key, listed.length);
        listed.push({ name: subject.name, seconds: subject.seconds, color: palette.list[i].color });
      }
    }
    const otherPosition = otherSeconds > 0 ? listed.length : -1;
    if (otherSeconds > 0) listed.push({ name: OTHER_SUBJECTS_LABEL, seconds: otherSeconds, color: OTHER_COLOR });
    subjects = listed;
    dailySubjects = [{ label: dayLabel(dates[0]), values: new Array(subjects.length).fill(0) }];
    for (const row of rows) {
      const seconds = Number(row.duration_s) || 0;
      const position = positionByKey.has(subjectKey(row)) ? positionByKey.get(subjectKey(row)) : otherPosition;
      if (position >= 0 && seconds > 0) dailySubjects[0].values[position] += seconds;
    }
  }

  const sevenBreakdown = dailyBreakdown(sevenRows, sevenDates, palette);

  // The rhythm calendar is a weekly view, not a strict copy of the report
  // interval. For reports shorter than 30 days, begin at the Saturday of the
  // week containing the first day shown by the calendar. A daily report keeps
  // its existing seven-day trend window, then rounds that window back to its
  // Saturday. `calendarRows` supplies real study data for these added days;
  // headline metrics and the other charts continue to use the exact interval.
  const calendarAnchorStart = singleDay ? sevenDates[0] : startDate;
  const calendarStartDate = dates.length < 30
    ? saturdayWeekStartDate(calendarAnchorStart)
    : calendarAnchorStart;
  const calendarDates = dateRange(calendarStartDate, endDate);
  const calendarSourceRows = calendarRows ?? (singleDay ? sevenRows : rows);
  const calendarBreakdown = dailyBreakdown(calendarSourceRows, calendarDates, palette);
  const data = {
    title,
    periodLabel,
    sessions: rows.length,
    recentSevenDays: sevenBreakdown.totals,
    subjects,
    dailySubjects,
    hourlySeconds: hourlyDistribution(rows, timeZone),
    daily: dates.map((date, i) => ({ label: dayLabel(date), seconds: period.totals[i] })),
    // Calendar days start at the Saturday of the first included week for
    // short reports, so the heatmap contains complete Saturday-first rows.
    calendarDays: calendarDates.map((date, i) => ({
      date,
      label: dayLabel(date),
      seconds: calendarBreakdown.totals[i],
      weekdayIndex: saturdayFirstWeekdayIndex(date),
    })),
  };
  if (singleDay) {
    data.trendDays = sevenDates.map((date, i) => ({ label: dayLabel(date), seconds: sevenBreakdown.totals[i] }));
    data.trendSubjects = palette.list.map(({ name, seconds, color }) => ({ name, seconds, color }));
    data.trendDailySubjects = sevenBreakdown.bySubject;
  }
  return data;
}
