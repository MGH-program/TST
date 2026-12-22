// Shared helpers: timezone math, Persian formatting, Jalali calendar dates,
// HTML escaping and subject-name normalization.
// Everything here is pure JavaScript so it can be unit-tested with plain Node.

// ---------------------------------------------------------------------------
// Persian formatting
// ---------------------------------------------------------------------------

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(input) {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Duration like "۲ ساعت و ۳۰ دقیقه", "۴۵ دقیقه" or "۲۰ ثانیه".
export function formatDurationPersian(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  if (hours > 0) {
    return minutes > 0
      ? `${toPersianDigits(hours)} ساعت و ${toPersianDigits(minutes)} دقیقه`
      : `${toPersianDigits(hours)} ساعت`;
  }
  if (minutes > 0) {
    return seconds > 0
      ? `${toPersianDigits(minutes)} دقیقه و ${toPersianDigits(seconds)} ثانیه`
      : `${toPersianDigits(minutes)} دقیقه`;
  }
  return `${toPersianDigits(seconds)} ثانیه`;
}

// ---------------------------------------------------------------------------
// Timezone helpers (no external libraries; uses Intl which is fully supported
// in Cloudflare Workers and in Node.js)
// ---------------------------------------------------------------------------

// Constructing an Intl.DateTimeFormat is comparatively expensive, and the
// HTML report calls these helpers many times (hour buckets, per-day labels),
// so one formatter per timezone is created and reused (Workers Free CPU limit).
const zonedFormatters = new Map();

function zonedParts(epochMs, timeZone) {
  let dtf = zonedFormatters.get(timeZone);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    zonedFormatters.set(timeZone, dtf);
  }
  const out = {};
  for (const part of dtf.formatToParts(epochMs)) {
    if (part.type !== 'literal') out[part.type] = part.value;
  }
  return out; // { year, month, day, hour, minute, second }
}

// Offset (in ms) of the timezone at the given instant. Positive = ahead of UTC.
export function getOffsetMs(epochMs, timeZone) {
  const p = zonedParts(epochMs, timeZone);
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second),
  );
  return asUtc - epochMs;
}

// The most recent local-midnight instant (UTC epoch ms) at or before epochMs.
// For Asia/Tehran (UTC+3:30) and epochMs = 20:30 UTC, this returns 20:30 UTC
// of the same day (which is midnight starting the new Tehran day).
export function lastLocalMidnightUtc(epochMs, timeZone) {
  const offset = getOffsetMs(epochMs, timeZone);
  const wall = epochMs + offset; // wall-clock time expressed "as if UTC"
  const wallMidnight = Math.floor(wall / 86400000) * 86400000;
  return wallMidnight - offset;
}

// Local calendar date as "YYYY-MM-DD" in the given timezone.
export function localDateStr(epochMs, timeZone) {
  const p = zonedParts(epochMs, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

// Local wall-clock time "HH:MM" in the given timezone.
export function localTimeStr(epochMs, timeZone) {
  const p = zonedParts(epochMs, timeZone);
  return `${p.hour}:${p.minute}`;
}

// Persian weekday name, e.g. "دوشنبه".
export function persianWeekday(epochMs, timeZone) {
  try {
    return new Intl.DateTimeFormat('fa-IR', { timeZone, weekday: 'long' }).format(epochMs);
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Jalali (Solar Hijri) calendar conversion — well-known algorithm from the
// "jdf" library family. Only Gregorian -> Jalali is needed here.
// ---------------------------------------------------------------------------

const JALALI_MONTHS = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
];

const GREGORIAN_DAY_OF_MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

function jdiv(a, b) {
  return Math.trunc(a / b);
}

export function gregorianToJalali(gy, gm, gd) {
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days =
    355666 +
    365 * gy +
    jdiv(gy2 + 3, 4) -
    jdiv(gy2 + 99, 100) +
    jdiv(gy2 + 399, 400) +
    gd +
    GREGORIAN_DAY_OF_MONTH_START[gm - 1];
  let jy = -1595 + 33 * jdiv(days, 12053);
  days %= 12053;
  jy += 4 * jdiv(days, 1461);
  days %= 1461;
  if (days > 365) {
    jy += jdiv(days - 1, 365);
    days = (days - 1) % 365;
  }
  let jm;
  let jd;
  if (days < 186) {
    jm = 1 + jdiv(days, 31);
    jd = 1 + (days % 31);
  } else {
    jm = 7 + jdiv(days - 186, 30);
    jd = 1 + ((days - 186) % 30);
  }
  return { jy, jm, jd };
}

// Jalali parts of a plain "YYYY-MM-DD" calendar date (already a local date, so
// no timezone work is needed): { jy, jm, jd, monthName }.
export function jalaliPartsFromDateStr(dateStr) {
  const [gy, gm, gd] = dateStr.split('-').map(Number);
  const { jy, jm, jd } = gregorianToJalali(gy, gm, gd);
  return { jy, jm, jd, monthName: JALALI_MONTHS[jm - 1] };
}

// Long Jalali date in Persian, e.g. "۱۰ آذر ۱۴۰۴".
export function jalaliLongDate(epochMs, timeZone) {
  const p = zonedParts(epochMs, timeZone);
  const { jy, jm, jd } = gregorianToJalali(Number(p.year), Number(p.month), Number(p.day));
  return `${toPersianDigits(jd)} ${JALALI_MONTHS[jm - 1]} ${toPersianDigits(jy)}`;
}

// ---------------------------------------------------------------------------
// Subject name normalization
// ---------------------------------------------------------------------------

// Normalizes a subject name so that lookups are case-insensitive and tolerant
// of common Persian/Arabic character variants (ي/ی, ك/ک, أ/إ/آ/ا, ة/ه,
// Persian/Arabic digits, ZWNJ, diacritics, extra whitespace).
export function normalizeSubjectName(raw) {
  let s = String(raw).normalize('NFKC').trim().toLowerCase();
  s = s
    .replace(/[\u064B-\u0652\u0670]/g, '') // Arabic diacritics (tashkeel)
    .replace(/\u064A/g, '\u06CC') // ي -> ی
    .replace(/\u0643/g, '\u06A9') // ك -> ک
    .replace(/[\u0623\u0625\u0622]/g, '\u0627') // أ إ آ -> ا
    .replace(/\u0629/g, '\u0647') // ة -> ه
    .replace(/[\u200C\u200E\u200F]/g, ' ') // ZWNJ / direction marks -> space
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0)) // ۰-۹ -> 0-9
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660)) // ٠-٩ -> 0-9
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}
