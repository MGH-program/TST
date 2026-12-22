import { db } from 'sdk';
import { decodeBase64Json } from '../lib/migration-utils.js';

const TABLES = {
  users: { columns: ['telegram_id', 'first_name', 'private_chat', 'created_at', 'updated_at'], key: ['telegram_id'] },
  subjects: { columns: ['id', 'user_id', 'name', 'norm_name', 'created_at'], key: ['id'] },
  sessions: { columns: ['id', 'user_id', 'subject_id', 'subject_name', 'norm_name', 'started_at', 'ended_at', 'duration_s', 'study_date', 'created_at', 'chat_id', 'split_key'], key: ['id'] },
  active_timers: { columns: ['user_id', 'subject_id', 'subject_name', 'norm_name', 'started_at', 'chat_id', 'member_tag_backup', 'session_started_at'], key: ['user_id'] },
  daily_reports: { columns: ['user_id', 'report_date', 'sent_at'], key: ['user_id', 'report_date'] },
  processed_updates: { columns: ['update_id', 'processed_at'], key: ['update_id'] },
  exam_series: { columns: ['id', 'user_id', 'name', 'norm_name', 'created_at'], key: ['id'] },
  exam_subjects: { columns: ['id', 'series_id', 'user_id', 'name', 'norm_name', 'created_at'], key: ['id'] },
  exams: { columns: ['id', 'series_id', 'user_id', 'exam_date', 'created_at'], key: ['id'] },
  exam_total_scores: { columns: ['exam_id', 'series_id', 'user_id', 'score', 'updated_at'], key: ['exam_id'] },
  exam_subject_scores: { columns: ['exam_id', 'subject_id', 'series_id', 'user_id', 'score', 'updated_at'], key: ['exam_id', 'subject_id'] },
  exam_subject_percentages: { columns: ['exam_id', 'subject_id', 'series_id', 'user_id', 'percentage', 'updated_at'], key: ['exam_id', 'subject_id'] },
  exam_interactions: { columns: ['user_id', 'chat_id', 'state_json', 'updated_at'], key: ['user_id', 'chat_id'] },
  user_theme_preferences: { columns: ['user_id', 'theme', 'color_mode', 'updated_at'], key: ['user_id'] },
};

export default async function (input = {}) {
  const payload = decodeBase64Json(input.encoded);
  const config = TABLES[payload?.table];
  if (!config) throw new Error('Unsupported migration table');
  if (!Array.isArray(payload.rows) || payload.rows.length < 1 || payload.rows.length > 40) {
    throw new Error('A migration batch must contain between 1 and 40 rows');
  }

  const columns = config.columns;
  const bindings = {};
  let parameterIndex = 0;
  const groups = payload.rows.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid migration row');
    const placeholders = columns.map((column) => {
      const key = `:p${parameterIndex++}`;
      bindings[key] = Object.hasOwn(row, column) ? row[column] : null;
      return key;
    });
    return `(${placeholders.join(', ')})`;
  });

  const columnSql = columns.map((column) => `"${column}"`).join(', ');
  const conflictSql = config.key.map((column) => `"${column}"`).join(', ');
  const updateColumns = columns.filter((column) => !config.key.includes(column));
  const updateSql = updateColumns.length
    ? `DO UPDATE SET ${updateColumns.map((column) => `"${column}" = excluded."${column}"`).join(', ')}`
    : 'DO NOTHING';
  const statement = `INSERT INTO "${payload.table}" (${columnSql}) VALUES ${groups.join(', ')} ON CONFLICT (${conflictSql}) ${updateSql}`;
  const result = await db.run(statement, bindings);
  return {
    table: payload.table,
    rows_received: payload.rows.length,
    rows_affected: result.rowsAffected,
  };
}
