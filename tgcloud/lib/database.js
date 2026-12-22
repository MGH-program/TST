// All D1 (SQLite) access in one place.
// Every query uses prepared statements with bound parameters.
// Timestamps are UTC epoch milliseconds; study_date is "YYYY-MM-DD" in the
// bot's configured timezone.

// Insert or refresh a user. Returns { existed }.
export async function ensureUser(db, telegramId, firstName, isPrivateChat, nowMs) {
  const existing = await db
    .prepare('SELECT telegram_id, private_chat FROM users WHERE telegram_id = ?')
    .bind(telegramId)
    .first();
  if (existing) {
    if (isPrivateChat && !existing.private_chat) {
      await db
        .prepare('UPDATE users SET first_name = ?, private_chat = 1, updated_at = ? WHERE telegram_id = ?')
        .bind(firstName, nowMs, telegramId)
        .run();
    } else if (firstName !== existing.first_name) {
      await db
        .prepare('UPDATE users SET first_name = ?, updated_at = ? WHERE telegram_id = ?')
        .bind(firstName, nowMs, telegramId)
        .run();
    }
    return { existed: true };
  }
  await db
    .prepare('INSERT INTO users (telegram_id, first_name, private_chat, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .bind(telegramId, firstName, isPrivateChat ? 1 : 0, nowMs, nowMs)
    .run();
  return { existed: false };
}

// Users eligible for private daily reports (they have talked to the bot in a
// private chat at least once, i.e. sent /start).
export async function listUsersForReports(db) {
  const { results } = await db
    .prepare('SELECT telegram_id, first_name FROM users WHERE private_chat = 1 ORDER BY telegram_id')
    .all();
  return results;
}

export async function countSubjects(db, userId) {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM subjects WHERE user_id = ?')
    .bind(userId)
    .first();
  return row ? row.n : 0;
}

export async function listSubjects(db, userId) {
  const { results } = await db
    .prepare('SELECT id, name FROM subjects WHERE user_id = ? ORDER BY created_at, id')
    .bind(userId)
    .all();
  return results;
}

export async function findSubject(db, userId, normName) {
  return db
    .prepare('SELECT id, name, norm_name FROM subjects WHERE user_id = ? AND norm_name = ?')
    .bind(userId, normName)
    .first();
}

export async function insertSubject(db, userId, name, normName, nowMs) {
  const res = await db
    .prepare('INSERT INTO subjects (user_id, name, norm_name, created_at) VALUES (?, ?, ?, ?)')
    .bind(userId, name, normName, nowMs)
    .run();
  return res.meta.last_row_id;
}

export async function deleteSubject(db, userId, subjectId) {
  const res = await db
    .prepare('DELETE FROM subjects WHERE user_id = ? AND id = ?')
    .bind(userId, subjectId)
    .run();
  return res.meta.changes > 0;
}

export async function getActiveTimer(db, userId) {
  return db
    .prepare('SELECT user_id, subject_id, subject_name, norm_name, started_at, COALESCE(session_started_at, started_at) AS session_started_at, chat_id, member_tag_backup FROM active_timers WHERE user_id = ?')
    .bind(userId)
    .first();
}

export async function listActiveTimersForChat(db, chatId) {
  const { results } = await db
    .prepare(
      `SELECT a.user_id, a.subject_name, a.started_at,
              COALESCE(a.session_started_at, a.started_at) AS session_started_at,
              COALESCE(u.first_name, 'عضو') AS first_name
       FROM active_timers a
       LEFT JOIN users u ON u.telegram_id = a.user_id
       WHERE a.chat_id = ?
       ORDER BY a.started_at ASC, a.user_id ASC`,
    )
    .bind(chatId)
    .all();
  return results;
}

export async function saveActiveTimer(db, userId, subjectId, subjectName, normName, startedAtMs, chatId, memberTagBackup = null) {
  // The PRIMARY KEY on user_id makes duplicates impossible: one timer per user.
  await db
    .prepare(
      `INSERT INTO active_timers (user_id, subject_id, subject_name, norm_name, started_at, session_started_at, chat_id, member_tag_backup)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET
         subject_id = excluded.subject_id,
         subject_name = excluded.subject_name,
         norm_name = excluded.norm_name,
         started_at = excluded.started_at,
         session_started_at = excluded.session_started_at,
         chat_id = excluded.chat_id,
         member_tag_backup = excluded.member_tag_backup`,
    )
    .bind(userId, subjectId, subjectName, normName, startedAtMs, startedAtMs, chatId, memberTagBackup)
    .run();
}

// Optimistic delete: only removes the row if it still has the same start time.
// Returns false when another command stopped/changed the timer first, which
// prevents double-saving the same session.
export async function removeActiveTimer(db, userId, startedAtMs) {
  const res = await db
    .prepare('DELETE FROM active_timers WHERE user_id = ? AND started_at = ?')
    .bind(userId, startedAtMs)
    .run();
  return res.meta.changes > 0;
}

export async function insertSession(db, session) {
  await db
    .prepare(
      `INSERT INTO sessions (user_id, subject_id, subject_name, norm_name, started_at, ended_at, duration_s, study_date, created_at, chat_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      session.userId,
      session.subjectId,
      session.subjectName,
      session.normName,
      session.startedAt,
      session.endedAt,
      session.durationS,
      session.studyDate,
      session.createdAt,
      session.chatId ?? null,
    )
    .run();
}

export async function listSessionsForDate(db, userId, studyDate) {
  const { results } = await db
    .prepare('SELECT subject_name, norm_name, duration_s FROM sessions WHERE user_id = ? AND study_date = ? ORDER BY started_at')
    .bind(userId, studyDate)
    .all();
  return results;
}

// Lifetime per-day totals used to reconstruct the personal study garden.
export async function listGardenStudyDays(db, userId) {
  const { results } = await db
    .prepare(
      `SELECT study_date, SUM(duration_s) AS duration_s
       FROM sessions
       WHERE user_id = ?
       GROUP BY study_date
       ORDER BY study_date`,
    )
    .bind(userId)
    .all();
  return results;
}



export async function listSessionsForRange(db, userId, startDate, endDate) {
  const { results } = await db
    .prepare(
      `SELECT subject_name, norm_name, duration_s, study_date, started_at, ended_at
       FROM sessions
       WHERE user_id = ? AND study_date >= ? AND study_date <= ?
       ORDER BY study_date, started_at`,
    )
    .bind(userId, startDate, endDate)
    .all();
  return results;
}

// Group reports include only sessions explicitly started in this Telegram
// group. Legacy sessions have chat_id = NULL and cannot safely be attributed
// to a group.
export async function listGroupSessionsForRange(db, chatId, startDate, endDate) {
  const { results } = await db
    .prepare(
      `SELECT s.user_id AS telegram_id, u.first_name, s.subject_name, s.norm_name,
              s.duration_s, s.study_date, s.started_at, s.ended_at
       FROM sessions s
       LEFT JOIN users u ON u.telegram_id = s.user_id
       WHERE s.chat_id = ? AND s.study_date >= ? AND s.study_date <= ?
       ORDER BY s.study_date, s.user_id, s.started_at`,
    )
    .bind(chatId, startDate, endDate)
    .all();
  return results;
}

export async function listActiveTimersStartedBefore(db, boundaryMs) {
  const { results } = await db
    .prepare('SELECT user_id, subject_id, subject_name, norm_name, started_at, chat_id FROM active_timers WHERE started_at < ? ORDER BY user_id')
    .bind(boundaryMs)
    .all();
  return results;
}

// Atomically record that this Telegram update was seen. Returns false when the
// update was already processed (duplicate delivery).
export async function markUpdateProcessed(db, updateId, nowMs) {
  const res = await db
    .prepare('INSERT INTO processed_updates (update_id, processed_at) VALUES (?, ?) ON CONFLICT (update_id) DO NOTHING')
    .bind(updateId, nowMs)
    .run();
  return res.meta.changes > 0;
}

// Atomically claim the right to send a user's report for a date. Returns false
// when the report was already delivered (idempotent daily reports).
export async function claimDailyReport(db, userId, reportDate, nowMs) {
  const res = await db
    .prepare('INSERT INTO daily_reports (user_id, report_date, sent_at) VALUES (?, ?, ?) ON CONFLICT (user_id, report_date) DO NOTHING')
    .bind(userId, reportDate, nowMs)
    .run();
  return res.meta.changes > 0;
}

// Release a claim when delivery failed, so the next cron run can retry.
export async function unclaimDailyReport(db, userId, reportDate) {
  const res = await db
    .prepare('DELETE FROM daily_reports WHERE user_id = ? AND report_date = ?')
    .bind(userId, reportDate)
    .run();
  return res.meta.changes > 0;
}

export async function cleanupProcessedUpdates(db, beforeMs) {
  await db.prepare('DELETE FROM processed_updates WHERE processed_at < ?').bind(beforeMs).run();
}


// ---------------------------------------------------------------------------
// Per-user HTML report appearance
// ---------------------------------------------------------------------------

export async function getUserThemePreferences(db, userId) {
  const row = await db
    .prepare('SELECT theme, color_mode FROM user_theme_preferences WHERE user_id = ?')
    .bind(userId)
    .first();
  return row
    ? { theme: row.theme, mode: row.color_mode }
    : { theme: 'current', mode: 'dark' };
}

export async function setUserThemePreferences(db, userId, theme, colorMode, nowMs) {
  await db
    .prepare(
      `INSERT INTO user_theme_preferences (user_id, theme, color_mode, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET
         theme = excluded.theme,
         color_mode = excluded.color_mode,
         updated_at = excluded.updated_at`,
    )
    .bind(userId, theme, colorMode, nowMs)
    .run();
  return { theme, mode: colorMode };
}

// ---------------------------------------------------------------------------
// Exam management
// ---------------------------------------------------------------------------

export async function listExamSeries(db, userId) {
  const { results } = await db
    .prepare('SELECT id, name FROM exam_series WHERE user_id = ? ORDER BY created_at, id')
    .bind(userId)
    .all();
  return results;
}

export async function findExamSeries(db, userId, seriesId) {
  return db
    .prepare('SELECT id, name FROM exam_series WHERE id = ? AND user_id = ?')
    .bind(seriesId, userId)
    .first();
}

export async function findExamSeriesByName(db, userId, normName) {
  return db
    .prepare('SELECT id, name FROM exam_series WHERE user_id = ? AND norm_name = ?')
    .bind(userId, normName)
    .first();
}

export async function insertExamSeries(db, userId, name, normName, nowMs) {
  const res = await db
    .prepare('INSERT INTO exam_series (user_id, name, norm_name, created_at) VALUES (?, ?, ?, ?)')
    .bind(userId, name, normName, nowMs)
    .run();
  return res.meta.last_row_id;
}

export async function listExamSubjects(db, userId, seriesId) {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.name
       FROM exam_subjects s
       JOIN exam_series es ON es.id = s.series_id
       WHERE s.user_id = ? AND s.series_id = ? AND es.user_id = ?
       ORDER BY s.created_at, s.id`,
    )
    .bind(userId, seriesId, userId)
    .all();
  return results;
}

export async function findExamSubject(db, userId, seriesId, subjectId) {
  return db
    .prepare('SELECT id, name FROM exam_subjects WHERE id = ? AND series_id = ? AND user_id = ?')
    .bind(subjectId, seriesId, userId)
    .first();
}

export async function findExamSubjectByName(db, userId, seriesId, normName) {
  return db
    .prepare('SELECT id, name FROM exam_subjects WHERE series_id = ? AND user_id = ? AND norm_name = ?')
    .bind(seriesId, userId, normName)
    .first();
}

export async function insertExamSubject(db, userId, seriesId, name, normName, nowMs) {
  const res = await db
    .prepare('INSERT INTO exam_subjects (series_id, user_id, name, norm_name, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(seriesId, userId, name, normName, nowMs)
    .run();
  return res.meta.last_row_id;
}

export async function listExams(db, userId, seriesId) {
  const { results } = await db
    .prepare(
      `SELECT id, exam_date
       FROM exams
       WHERE user_id = ? AND series_id = ?
       ORDER BY exam_date`,
    )
    .bind(userId, seriesId)
    .all();
  return results;
}

export async function findExam(db, userId, seriesId, examId) {
  return db
    .prepare('SELECT id, exam_date FROM exams WHERE id = ? AND series_id = ? AND user_id = ?')
    .bind(examId, seriesId, userId)
    .first();
}

export async function findExamByDate(db, userId, seriesId, examDate) {
  return db
    .prepare('SELECT id, exam_date FROM exams WHERE series_id = ? AND user_id = ? AND exam_date = ?')
    .bind(seriesId, userId, examDate)
    .first();
}

export async function insertExam(db, userId, seriesId, examDate, nowMs) {
  const res = await db
    .prepare('INSERT INTO exams (series_id, user_id, exam_date, created_at) VALUES (?, ?, ?, ?)')
    .bind(seriesId, userId, examDate, nowMs)
    .run();
  return res.meta.last_row_id;
}

export async function getExamTotalScore(db, userId, examId) {
  return db
    .prepare('SELECT score FROM exam_total_scores WHERE exam_id = ? AND user_id = ?')
    .bind(examId, userId)
    .first();
}

export async function upsertExamTotalScore(db, userId, seriesId, examId, score, nowMs) {
  await db
    .prepare(
      `INSERT INTO exam_total_scores (exam_id, series_id, user_id, score, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(exam_id) DO UPDATE SET score = excluded.score, updated_at = excluded.updated_at`,
    )
    .bind(examId, seriesId, userId, score, nowMs)
    .run();
}

export async function getExamSubjectScore(db, userId, examId, subjectId) {
  return db
    .prepare('SELECT score FROM exam_subject_scores WHERE exam_id = ? AND subject_id = ? AND user_id = ?')
    .bind(examId, subjectId, userId)
    .first();
}

export async function upsertExamSubjectScore(db, userId, seriesId, examId, subjectId, score, nowMs) {
  await db
    .prepare(
      `INSERT INTO exam_subject_scores (exam_id, subject_id, series_id, user_id, score, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(exam_id, subject_id) DO UPDATE SET score = excluded.score, updated_at = excluded.updated_at`,
    )
    .bind(examId, subjectId, seriesId, userId, score, nowMs)
    .run();
}

export async function getExamSubjectPercentage(db, userId, examId, subjectId) {
  return db
    .prepare('SELECT percentage FROM exam_subject_percentages WHERE exam_id = ? AND subject_id = ? AND user_id = ?')
    .bind(examId, subjectId, userId)
    .first();
}

export async function upsertExamSubjectPercentage(db, userId, seriesId, examId, subjectId, percentage, nowMs) {
  await db
    .prepare(
      `INSERT INTO exam_subject_percentages (exam_id, subject_id, series_id, user_id, percentage, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(exam_id, subject_id) DO UPDATE SET percentage = excluded.percentage, updated_at = excluded.updated_at`,
    )
    .bind(examId, subjectId, seriesId, userId, percentage, nowMs)
    .run();
}

export async function listExamScoreReport(db, userId, seriesId) {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.exam_date, t.score AS total_score
       FROM exams e
       LEFT JOIN exam_total_scores t
         ON t.exam_id = e.id AND t.user_id = ?
       WHERE e.user_id = ? AND e.series_id = ?
       ORDER BY e.exam_date`,
    )
    .bind(userId, userId, seriesId)
    .all();

  const { results: subjectResults } = await db
    .prepare(
      `SELECT s.id AS subject_id, s.name AS subject_name, e.exam_date, sc.score
       FROM exam_subject_scores sc
       JOIN exams e ON e.id = sc.exam_id
       JOIN exam_subjects s ON s.id = sc.subject_id
       WHERE sc.user_id = ? AND sc.series_id = ? AND e.user_id = ?
       ORDER BY e.exam_date, s.created_at, s.id`,
    )
    .bind(userId, seriesId, userId)
    .all();
  return { totals: results, subjects: subjectResults };
}

export async function listExamPercentageReport(db, userId, seriesId) {
  const { results } = await db
    .prepare(
      `SELECT e.id AS exam_id, e.exam_date, s.id AS subject_id, s.name AS subject_name, p.percentage
       FROM exams e
       CROSS JOIN exam_subjects s
       LEFT JOIN exam_subject_percentages p
         ON p.exam_id = e.id AND p.subject_id = s.id AND p.user_id = ?
       WHERE e.user_id = ? AND e.series_id = ? AND s.series_id = e.series_id AND s.user_id = ?
       ORDER BY e.exam_date, s.created_at, s.id`,
    )
    .bind(userId, userId, seriesId, userId)
    .all();
  return results;
}

export async function getExamInteraction(db, userId, chatId) {
  const row = await db
    .prepare('SELECT state_json, updated_at FROM exam_interactions WHERE user_id = ? AND chat_id = ?')
    .bind(userId, chatId)
    .first();
  if (!row) return null;
  try {
    return { state: JSON.parse(row.state_json), updatedAt: row.updated_at };
  } catch {
    return null;
  }
}

export async function setExamInteraction(db, userId, chatId, state, nowMs) {
  await db
    .prepare(
      `INSERT INTO exam_interactions (user_id, chat_id, state_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, chat_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
    )
    .bind(userId, chatId, JSON.stringify(state), nowMs)
    .run();
}

export async function clearExamInteraction(db, userId, chatId) {
  await db
    .prepare('DELETE FROM exam_interactions WHERE user_id = ? AND chat_id = ?')
    .bind(userId, chatId)
    .run();
}
