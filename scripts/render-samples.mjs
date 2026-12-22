// Generates sample HTML reports through the REAL pipeline (D1 query ->
// statistics -> chart data -> HTML) using the in-memory D1 stand-in from the
// tests. Output goes to ./samples (or the directory given as first argument).
//
// Usage:  node scripts/render-samples.mjs [outDir]

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import * as dbApi from '../src/database.js';
import { buildPreviewReportForEndDate, buildGroupReportForEndDate, buildDailyReportForDate, renderReportHtml } from '../src/reports.js';
import { createTestDb, makeEnv } from '../test/helpers.js';

const outDir = process.argv[2] ? pathToFileURL(`${resolve(process.argv[2])}/`) : new URL('../samples/', import.meta.url);
mkdirSync(outDir, { recursive: true });

const TEHRAN_OFFSET_MS = 3.5 * 3600000;
const END_DATE = '2026-12-04'; // 13 Azar 1405
const NOW_MS = localMs(END_DATE, 22, 0);

function localMs(dateStr, hour, minute = 0) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d, hour, minute) - TEHRAN_OFFSET_MS;
}
function shift(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days, 12));
  return t.toISOString().slice(0, 10);
}
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

async function addSession(db, { userId, subject, date, hour, minute = 0, seconds, chatId = null }) {
  const startedAt = localMs(date, hour, minute);
  await dbApi.insertSession(db, {
    userId,
    subjectId: null,
    subjectName: subject,
    normName: subject.toLowerCase(),
    startedAt,
    endedAt: startedAt + seconds * 1000,
    durationS: seconds,
    studyDate: date,
    createdAt: startedAt + seconds * 1000,
    chatId,
  });
}

// Spread random sessions over a date range.
async function seedRandom(db, { userId, subjects, from, days, perDay = [1, 4], seed, chatId = null, weights, minutes = [8, 75], hours = [6, 23] }) {
  const rand = rng(seed);
  for (let i = 0; i < days; i++) {
    const date = shift(from, i);
    const count = perDay[0] + Math.floor(rand() * (perDay[1] - perDay[0] + 1));
    for (let k = 0; k < count; k++) {
      let r = rand() * (weights ? weights.reduce((a, b) => a + b, 0) : subjects.length);
      let idx = 0;
      if (weights) { while (idx < subjects.length - 1 && r > weights[idx]) { r -= weights[idx]; idx++; } }
      else idx = Math.floor(r);
      await addSession(db, {
        userId,
        subject: subjects[idx],
        date,
        hour: hours[0] + Math.floor(rand() * (hours[1] - hours[0])),
        minute: Math.floor(rand() * 60),
        seconds: (minutes[0] + Math.floor(rand() * (minutes[1] - minutes[0]))) * 60 + Math.floor(rand() * 60),
        chatId,
      });
    }
  }
}

const out = (name, html) => { writeFileSync(new URL(name, outDir), html); console.log('wrote', name, `${(html.length / 1024).toFixed(1)} KB`); };
const subjectsFa = ['ریاضی', 'فیزیک', 'شیمی', 'زیست‌شناسی', 'ادبیات فارسی', 'زبان انگلیسی', 'عربی', 'دین و زندگی'];

// 1. Personal daily report (today, with a running timer)
{
  const db = createTestDb(); const env = makeEnv(db);
  await dbApi.ensureUser(db, 100, 'علی', true, NOW_MS);
  await addSession(db, { userId: 100, subject: 'ریاضی', date: END_DATE, hour: 7, minute: 40, seconds: 55 * 60 });
  await addSession(db, { userId: 100, subject: 'فیزیک', date: END_DATE, hour: 9, minute: 15, seconds: 80 * 60 });
  await addSession(db, { userId: 100, subject: 'ریاضی', date: END_DATE, hour: 12, minute: 30, seconds: 45 * 60 });
  await addSession(db, { userId: 100, subject: 'شیمی', date: END_DATE, hour: 15, minute: 50, seconds: 70 * 60 });
  await addSession(db, { userId: 100, subject: 'فیزیک', date: END_DATE, hour: 18, minute: 20, seconds: 35 * 60 });
  await seedRandom(db, { userId: 100, subjects: subjectsFa.slice(0, 3), from: shift(END_DATE, -6), days: 6, seed: 11 });
  await dbApi.saveActiveTimer(db, 100, null, 'شیمی', 'شیمی', localMs(END_DATE, 21, 10), 100);
  out('personal-daily.html', renderReportHtml(await buildPreviewReportForEndDate(env, 100, END_DATE, 1, NOW_MS)));
  out('nightly-daily.html', renderReportHtml(await buildDailyReportForDate(env, 100, END_DATE)));
}

// 2. Personal 7 / 30 day
{
  const db = createTestDb(); const env = makeEnv(db);
  await seedRandom(db, { userId: 100, subjects: subjectsFa.slice(0, 5), from: shift(END_DATE, -29), days: 30, seed: 7, weights: [4, 3, 2, 1.5, 1] });
  out('personal-7d.html', renderReportHtml(await buildPreviewReportForEndDate(env, 100, END_DATE, 7, NOW_MS)));
  out('personal-30d.html', renderReportHtml(await buildPreviewReportForEndDate(env, 100, END_DATE, 30, NOW_MS)));
}

// 3. Group 7 day (another group's data and legacy NULL-chat sessions are excluded)
{
  const db = createTestDb(); const env = makeEnv(db);
  const members = [[201, 'سارا'], [202, 'امیر'], [203, 'نگار'], [204, 'Daniel']];
  for (const [id, name] of members) await dbApi.ensureUser(db, id, name, false, NOW_MS);
  for (const [i, [id]] of members.entries()) {
    await seedRandom(db, { userId: id, subjects: subjectsFa.slice(0, 4), from: shift(END_DATE, -6), days: 7, seed: 100 + i, chatId: -500, weights: [3, 2 + i % 2, 1.5, 1] });
  }
  await seedRandom(db, { userId: 201, subjects: ['فقط گروه دیگر'], from: shift(END_DATE, -6), days: 7, seed: 999, chatId: -900 });
  out('group-7d.html', renderReportHtml(await buildGroupReportForEndDate(env, -500, END_DATE, 7)));
  out('group-empty.html', renderReportHtml(await buildGroupReportForEndDate(env, -123, END_DATE, 7)));
}

// 4. Edge cases
{
  const db = createTestDb(); const env = makeEnv(db);
  out('edge-empty-7d.html', renderReportHtml(await buildPreviewReportForEndDate(env, 555, END_DATE, 7, NOW_MS)));
  out('edge-empty-daily.html', renderReportHtml(await buildPreviewReportForEndDate(env, 555, END_DATE, 1, NOW_MS)));
}
{
  const db = createTestDb(); const env = makeEnv(db);
  await seedRandom(db, { userId: 1, subjects: ['ریاضی'], from: shift(END_DATE, -6), days: 7, seed: 5, perDay: [0, 2] });
  out('edge-one-subject.html', renderReportHtml(await buildPreviewReportForEndDate(env, 1, END_DATE, 7, NOW_MS)));
}
{
  const db = createTestDb(); const env = makeEnv(db);
  const twelve = Array.from({ length: 12 }, (_, i) => `درس شماره ${i + 1}`);
  await seedRandom(db, { userId: 2, subjects: twelve, from: shift(END_DATE, -13), days: 14, seed: 21, perDay: [2, 5], weights: [6, 5, 4, 3.5, 3, 2.5, 2, 1.6, 1.3, 1, .8, .6] });
  out('edge-twelve-subjects.html', renderReportHtml(await buildPreviewReportForEndDate(env, 2, END_DATE, 14, NOW_MS)));
}
{
  const db = createTestDb(); const env = makeEnv(db);
  await addSession(db, { userId: 3, subject: 'ریاضی', date: END_DATE, hour: 9, seconds: 6 * 3600 });
  await addSession(db, { userId: 3, subject: 'فیزیک', date: shift(END_DATE, -2), hour: 22, seconds: 3 });
  await addSession(db, { userId: 3, subject: 'شیمی', date: shift(END_DATE, -4), hour: 23, minute: 59, seconds: 1 });
  out('edge-uneven.html', renderReportHtml(await buildPreviewReportForEndDate(env, 3, END_DATE, 7, NOW_MS)));
}
{
  const db = createTestDb(); const env = makeEnv(db);
  await seedRandom(db, { userId: 4, subjects: subjectsFa.slice(0, 6), from: shift(END_DATE, -89), days: 90, seed: 33, perDay: [0, 4] });
  out('edge-90d.html', renderReportHtml(await buildPreviewReportForEndDate(env, 4, END_DATE, 90, NOW_MS)));
}
{
  const db = createTestDb(); const env = makeEnv(db);
  await dbApi.ensureUser(db, 6, '<img src=x onerror=alert(1)>', false, NOW_MS);
  const nasty = ['</script><script>alert(1)</script>', '"quoted" & <b>bold</b>', 'نام خیلی خیلی خیلی طولانی برای یک درس که باید بدون شکستن چیدمان نمایش داده شود'];
  for (const [i, name] of nasty.entries()) await addSession(db, { userId: 6, subject: name, date: shift(END_DATE, -i), hour: 8 + i, seconds: (30 + i * 10) * 60, chatId: -600 });
  out('edge-hostile-names-group.html', renderReportHtml(await buildGroupReportForEndDate(env, -600, END_DATE, 3)));
}
{
  // Sessions that cross hour boundaries and sit near midnight.
  const db = createTestDb(); const env = makeEnv(db);
  await addSession(db, { userId: 7, subject: 'ریاضی', date: END_DATE, hour: 8, minute: 45, seconds: 45 * 60 });
  await addSession(db, { userId: 7, subject: 'ریاضی', date: END_DATE, hour: 23, minute: 30, seconds: 29 * 60 });
  await addSession(db, { userId: 7, subject: 'فیزیک', date: END_DATE, hour: 0, minute: 5, seconds: 20 * 60 });
  out('edge-hour-boundaries.html', renderReportHtml(await buildPreviewReportForEndDate(env, 7, END_DATE, 1, NOW_MS)));
}
console.log('done ->', fileURLToPath(outDir));
