import { db } from 'sdk';
import { sql } from 'sdk/db';
import { decodeBase64Json } from '../lib/migration-utils.js';

const TABLES = [
  'users', 'subjects', 'sessions', 'active_timers', 'daily_reports',
  'processed_updates', 'exam_series', 'exam_subjects', 'exams',
  'exam_total_scores', 'exam_subject_scores', 'exam_subject_percentages',
  'exam_interactions', 'user_theme_preferences',
];

export default async function (input = {}) {
  const manifest = decodeBase64Json(input.encoded);
  const actual = {};
  for (const table of TABLES) {
    const row = await db.get(sql.raw(`SELECT COUNT(*) AS count FROM "${table}"`));
    actual[table] = Number(row?.count || 0);
  }
  const sessionStats = await db.get(sql`
    SELECT COUNT(*) AS count,
           COALESCE(SUM(duration_s), 0) AS duration_s_sum,
           MIN(started_at) AS min_started_at,
           MAX(ended_at) AS max_ended_at
    FROM sessions
  `);
  const expected = {};
  const mismatches = [];
  for (const table of TABLES) {
    const count = Number(manifest?.tables?.[table]?.count ?? -1);
    expected[table] = count;
    if (count !== actual[table]) mismatches.push({ table, expected: count, actual: actual[table] });
  }
  const sourceSessions = manifest?.tables?.sessions || {};
  const actualDuration = Number(sessionStats?.duration_s_sum || 0);
  const expectedDuration = Number(sourceSessions.duration_s_sum || 0);
  if (expectedDuration !== actualDuration) {
    mismatches.push({ table: 'sessions.duration_s_sum', expected: expectedDuration, actual: actualDuration });
  }
  for (const field of ['min_started_at', 'max_ended_at']) {
    const expectedValue = sourceSessions[field] ?? null;
    const actualValue = sessionStats?.[field] ?? null;
    if (expectedValue !== actualValue) {
      mismatches.push({ table: `sessions.${field}`, expected: expectedValue, actual: actualValue });
    }
  }
  return {
    ok: mismatches.length === 0,
    expected,
    actual,
    sessions: {
      duration_s_sum: actualDuration,
      min_started_at: sessionStats?.min_started_at ?? null,
      max_ended_at: sessionStats?.max_ended_at ?? null,
    },
    mismatches,
  };
}
