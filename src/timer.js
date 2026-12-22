// Timer state machine. All state lives in D1 (active_timers + sessions tables);
// there are no in-memory timers anywhere.

import * as dbApi from './database.js';
import { localDateStr, lastLocalMidnightUtc, normalizeSubjectName } from './util.js';

export const NO_SUBJECT_LABEL = 'بدون درس مشخص';
export const NO_SUBJECT_NORM = normalizeSubjectName(NO_SUBJECT_LABEL);

// Close a timer row and store it as one or two finished sessions.
// Returns the total saved seconds, or null when a racing command already
// stopped this timer (optimistic delete guard).
export async function closeTimer(db, timer, endedAtMs, timeZone) {
  const removed = await dbApi.removeActiveTimer(db, timer.user_id, timer.started_at);
  if (!removed) return null;

  const startDay = localDateStr(timer.started_at, timeZone);
  const endDay = localDateStr(endedAtMs - 1000, timeZone);

  if (startDay === endDay) {
    const durationS = Math.max(0, Math.floor((endedAtMs - timer.started_at) / 1000));
    await dbApi.insertSession(db, {
      userId: timer.user_id,
      subjectId: timer.subject_id,
      subjectName: timer.subject_name,
      normName: timer.norm_name,
      startedAt: timer.started_at,
      endedAt: endedAtMs,
      durationS,
      studyDate: startDay,
      createdAt: endedAtMs,
      chatId: timer.chat_id,
    });
    return durationS;
  }

  // The session crosses local midnight (for example when the scheduled cron
  // could not run). Split it at the midnight boundary so each day keeps its
  // own minutes, exactly like the cron-based split would do.
  const boundaryMs = lastLocalMidnightUtc(endedAtMs, timeZone);
  const firstS = Math.max(0, Math.floor((boundaryMs - timer.started_at) / 1000));
  const secondS = Math.max(0, Math.floor((endedAtMs - boundaryMs) / 1000));
  if (firstS > 0) {
    await dbApi.insertSession(db, {
      userId: timer.user_id,
      subjectId: timer.subject_id,
      subjectName: timer.subject_name,
      normName: timer.norm_name,
      startedAt: timer.started_at,
      endedAt: boundaryMs,
      durationS: firstS,
      studyDate: startDay,
      createdAt: endedAtMs,
      chatId: timer.chat_id,
    });
  }
  if (secondS > 0) {
    await dbApi.insertSession(db, {
      userId: timer.user_id,
      subjectId: timer.subject_id,
      subjectName: timer.subject_name,
      normName: timer.norm_name,
      startedAt: boundaryMs,
      endedAt: endedAtMs,
      durationS: secondS,
      studyDate: endDay,
      createdAt: endedAtMs,
      chatId: timer.chat_id,
    });
  }
  return firstS + secondS;
}

// Start studying. If a timer is already running, it is stopped and its
// duration is saved first (one active timer per user, globally).
export async function startStudyTimer(db, userId, chatId, subject, nowMs, timeZone, memberTagBackup = null) {
  const subjectName = subject ? subject.name : NO_SUBJECT_LABEL;
  const normName = subject ? subject.norm_name : NO_SUBJECT_NORM;

  const previous = await dbApi.getActiveTimer(db, userId);
  let stoppedPrevious = null;
  if (previous) {
    const durationS = await closeTimer(db, previous, nowMs, timeZone);
    if (durationS !== null) {
      stoppedPrevious = { name: previous.subject_name, durationS };
    }
  }

  await dbApi.saveActiveTimer(db, userId, subject ? subject.id : null, subjectName, normName, nowMs, chatId, memberTagBackup);
  return { stoppedPrevious };
}

// Stop the caller's timer. Returns null when the user has no active timer.
export async function stopStudyTimer(db, userId, nowMs, timeZone) {
  const timer = await dbApi.getActiveTimer(db, userId);
  if (!timer) return null;
  const durationS = await closeTimer(db, timer, nowMs, timeZone);
  if (durationS === null) return null; // lost a race against another command
  return { timer, durationS };
}

// Called by the daily cron at local midnight: every timer that started before
// the boundary is split. Part one (start -> midnight) is saved with the
// report day as study_date; the timer then continues from the boundary with
// the same subject, so stopping later records only the new day's minutes.
// Idempotent: after the update, started_at === boundary so a repeated run
// (or the catch-up cron) finds nothing left to split.
export async function splitTimersAtBoundary(db, boundaryMs, reportDateStr) {
  const timers = await dbApi.listActiveTimersStartedBefore(db, boundaryMs);
  if (timers.length === 0) return 0;

  for (const t of timers) {
    const durationS = Math.max(0, Math.floor((boundaryMs - t.started_at) / 1000));
    // The target runtime does not expose D1's transactional batch API. A stable
    // unique split_key makes this two-step sequence crash-safe: if the insert
    // succeeds but the timer update does not, the next run ignores the duplicate
    // insert and still advances the active timer.
    const splitKey = `midnight:${t.user_id}:${t.started_at}`;
    await db
      .prepare(
        `INSERT INTO sessions (user_id, subject_id, subject_name, norm_name, started_at, ended_at, duration_s, study_date, created_at, chat_id, split_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (split_key) DO NOTHING`,
      )
      .bind(t.user_id, t.subject_id, t.subject_name, t.norm_name, t.started_at, boundaryMs, durationS, reportDateStr, boundaryMs, t.chat_id, splitKey)
      .run();
    await db
      .prepare('UPDATE active_timers SET started_at = ? WHERE user_id = ? AND started_at = ?')
      .bind(boundaryMs, t.user_id, t.started_at)
      .run();
  }
  return timers.length;
}
