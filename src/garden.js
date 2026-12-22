// Personal study-garden progression. The garden is derived from the user's
// recorded study history; no separate progression state or migration is needed.

import { GARDEN_HTML_TEMPLATE } from './garden-assets.js';
import { getOffsetMs, jalaliLongDate, localDateStr, toPersianDigits } from './util.js';

export const GROWTH_STAGES = 30;
export const WITHER_STAGES = 7;
export const SECONDS_PER_GROWTH_STAGE = 10 * 60 * 60;

function addCalendarDay(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

function nextLocalMidnightUtc(epochMs, timeZone) {
  const [year, month, day] = localDateStr(epochMs, timeZone).split('-').map(Number);
  const nextDate = new Date(Date.UTC(year, month - 1, day + 1));
  const wallMidnight = Date.UTC(
    nextDate.getUTCFullYear(),
    nextDate.getUTCMonth(),
    nextDate.getUTCDate(),
  );

  // Convert the next local midnight to UTC. Rechecking the offset at the
  // candidate handles time-zone offset changes around daylight-saving dates.
  let candidate = wallMidnight - getOffsetMs(epochMs, timeZone);
  for (let i = 0; i < 3; i += 1) {
    const adjusted = wallMidnight - getOffsetMs(candidate, timeZone);
    if (Math.abs(adjusted - candidate) < 1000) break;
    candidate = adjusted;
  }
  return candidate > epochMs ? candidate : epochMs + 24 * 60 * 60 * 1000;
}

function addSeconds(map, dateStr, seconds) {
  if (seconds <= 0) return;
  map.set(dateStr, (map.get(dateStr) || 0) + seconds);
}

// Aggregate finished sessions and the currently-running timer by local date.
// A timer is split across local midnights if the midnight cron has not run yet.
export function collectDailyStudySeconds({ sessionDays = [], activeTimer = null, nowMs, timeZone }) {
  const totals = new Map();
  for (const row of sessionDays) {
    addSeconds(totals, row.study_date, Math.max(0, Number(row.duration_s) || 0));
  }

  if (activeTimer && Number.isFinite(Number(activeTimer.started_at))) {
    let cursor = Number(activeTimer.started_at);
    const end = Number(nowMs);
    if (cursor > end) return totals;
    if (cursor === end) {
      addSeconds(totals, localDateStr(cursor, timeZone), 1);
    } else {
      while (cursor < end) {
        const boundary = nextLocalMidnightUtc(cursor, timeZone);
        const segmentEnd = Math.min(end, boundary);
        const seconds = Math.max(1, Math.floor((segmentEnd - cursor) / 1000));
        addSeconds(totals, localDateStr(cursor, timeZone), seconds);
        cursor = segmentEnd;
      }
    }
  }

  return totals;
}

function newFlower(id) {
  return { id: `flower-${id}`, growthStage: 0, witherStage: 0 };
}

function growOneStage(flowers, nextFlowerId) {
  let current = flowers.at(-1);

  // If every flower has fallen, the next earned growth stage plants a new one.
  if (!current) {
    current = newFlower(nextFlowerId.value++);
    flowers.push(current);
  } else if (current.growthStage >= GROWTH_STAGES && current.witherStage === 0) {
    // The previous flower may have lost its successor during a long inactive
    // period. A new growth point plants and advances the next flower.
    current = newFlower(nextFlowerId.value++);
    flowers.push(current);
  }

  // A new 10-hour milestone first reverses one withering step. Only after the
  // flower has recovered does another milestone increase its growth stage.
  if (current.witherStage > 0) {
    current.witherStage -= 1;
    return;
  }

  if (current.growthStage < GROWTH_STAGES) {
    current.growthStage += 1;
  }

  // The next seed is planted immediately when the current flower completes.
  if (current.growthStage === GROWTH_STAGES && flowers.at(-1) === current) {
    flowers.push(newFlower(nextFlowerId.value++));
  }
}

function applyNoStudyDay(flowers) {
  const current = flowers.at(-1);
  if (!current) return;

  if (current.growthStage > 0) {
    current.growthStage -= 1;
    return;
  }

  current.witherStage += 1;
  if (current.witherStage >= WITHER_STAGES) {
    flowers.pop();
  }
}

// Replay the garden chronologically. `todayDate` is intentionally exempt from
// the no-study penalty until it is a completed calendar day.
export function replayGardenProgress(dailyTotals, startDate, todayDate) {
  if (!startDate || startDate > todayDate) {
    return { flowers: [], totalStudySeconds: 0, earnedGrowthStages: 0 };
  }

  const flowers = [newFlower(1)];
  const nextFlowerId = { value: 2 };
  let totalStudySeconds = 0;
  let earnedGrowthStages = 0;

  for (let date = startDate; date <= todayDate; date = addCalendarDay(date)) {
    const seconds = Math.max(0, Number(dailyTotals.get(date)) || 0);

    if (seconds > 0) {
      totalStudySeconds += seconds;
      const targetGrowthStages = Math.floor(totalStudySeconds / SECONDS_PER_GROWTH_STAGE);
      while (earnedGrowthStages < targetGrowthStages) {
        growOneStage(flowers, nextFlowerId);
        earnedGrowthStages += 1;
      }
    } else if (date < todayDate) {
      applyNoStudyDay(flowers);
    }
  }

  return { flowers, totalStudySeconds, earnedGrowthStages };
}

export function calculateGarden({ sessionDays, activeTimer, nowMs, timeZone }) {
  const dailyTotals = collectDailyStudySeconds({ sessionDays, activeTimer, nowMs, timeZone });
  const todayDate = localDateStr(nowMs, timeZone);
  const firstDate = [...dailyTotals.keys()].filter((date) => date <= todayDate).sort()[0] || null;
  const progress = replayGardenProgress(dailyTotals, firstDate, todayDate);
  return {
    ...progress,
    todayDate,
    firstDate,
    activeFlower: progress.flowers.at(-1) || null,
    completeFlowers: progress.flowers.filter(
      (flower) => flower.growthStage === GROWTH_STAGES && flower.witherStage === 0,
    ).length,
    witheringFlowers: progress.flowers.filter((flower) => flower.witherStage > 0).length,
  };
}

function safeJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function renderGardenHtml(garden, nowMs, timeZone) {
  const flowers = garden.flowers.map((flower) => ({
    id: flower.id,
    progress: flower.growthStage / GROWTH_STAGES,
    wither: flower.witherStage / WITHER_STAGES,
  }));
  const active = garden.activeFlower;
  const status = !active
    ? 'باغ در انتظار بذر بعدی است'
    : active.witherStage > 0
      ? `خشک‌شدن گل جاری: ${toPersianDigits(active.witherStage)} از ${toPersianDigits(WITHER_STAGES)}`
      : `رشد گل جاری: ${toPersianDigits(active.growthStage)} از ${toPersianDigits(GROWTH_STAGES)}`;

  return GARDEN_HTML_TEMPLATE
    .replaceAll('__FLOWER_COUNT__', toPersianDigits(garden.flowers.length))
    .replaceAll('__COMPLETE_COUNT__', toPersianDigits(garden.completeFlowers))
    .replaceAll('__CURRENT_STATUS__', status)
    .replaceAll('__UPDATED_DATE__', jalaliLongDate(nowMs, timeZone))
    .replace('__GARDEN_DATA__', safeJson(flowers));
}

export function buildGardenCaption(garden) {
  const current = garden.activeFlower;
  const status = !current
    ? 'باغ فعلاً گلی ندارد.'
    : current.witherStage > 0
      ? `خشک‌شدن گل جاری: ${toPersianDigits(current.witherStage)} از ${toPersianDigits(WITHER_STAGES)}`
      : `مرحلهٔ گل جاری: ${toPersianDigits(current.growthStage)} از ${toPersianDigits(GROWTH_STAGES)}`;
  return [
    `🌱 تعداد گل‌ها: ${toPersianDigits(garden.flowers.length)}`,
    `🌷 گل‌های کامل: ${toPersianDigits(garden.completeFlowers)}`,
    status,
  ].join('\n');
}
