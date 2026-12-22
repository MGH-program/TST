// Telegram Serverless schema for the existing YPTT data model.
// Foreign keys are deliberately omitted: Telegram Serverless does not enforce them.
import { table, integer, text, real, index, uniqueIndex } from 'sdk/db';

export const users = table('users', {
  telegramId: integer('telegram_id').primaryKey(),
  firstName: text('first_name'),
  privateChat: integer('private_chat').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const subjects = table('subjects', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull(),
  name: text('name').notNull(),
  normName: text('norm_name').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  userNorm: uniqueIndex('idx_subjects_user_norm').on(t.userId, t.normName),
  user: index('idx_subjects_user').on(t.userId),
}));

export const sessions = table('sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull(),
  subjectId: integer('subject_id'),
  subjectName: text('subject_name').notNull(),
  normName: text('norm_name').notNull(),
  startedAt: integer('started_at').notNull(),
  endedAt: integer('ended_at').notNull(),
  durationS: integer('duration_s').notNull(),
  studyDate: text('study_date').notNull(),
  createdAt: integer('created_at').notNull(),
  chatId: integer('chat_id'),
  splitKey: text('split_key'),
}, (t) => ({
  userDate: index('idx_sessions_user_date').on(t.userId, t.studyDate),
  userStarted: index('idx_sessions_user_started').on(t.userId, t.startedAt),
  chatDate: index('idx_sessions_chat_date').on(t.chatId, t.studyDate),
  splitKey: uniqueIndex('idx_sessions_split_key').on(t.splitKey),
}));

export const activeTimers = table('active_timers', {
  userId: integer('user_id').primaryKey(),
  subjectId: integer('subject_id'),
  subjectName: text('subject_name').notNull(),
  normName: text('norm_name').notNull(),
  startedAt: integer('started_at').notNull(),
  chatId: integer('chat_id').notNull(),
  memberTagBackup: text('member_tag_backup'),
  sessionStartedAt: integer('session_started_at'),
});

export const dailyReports = table('daily_reports', {
  userId: integer('user_id').notNull(),
  reportDate: text('report_date').notNull(),
  sentAt: integer('sent_at').notNull(),
}, (t) => ({
  userDate: uniqueIndex('idx_daily_reports_user_date').on(t.userId, t.reportDate),
}));

export const processedUpdates = table('processed_updates', {
  updateId: integer('update_id').primaryKey(),
  processedAt: integer('processed_at').notNull(),
});

export const examSeries = table('exam_series', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull(),
  name: text('name').notNull(),
  normName: text('norm_name').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  userNorm: uniqueIndex('idx_exam_series_user_norm').on(t.userId, t.normName),
  user: index('idx_exam_series_user').on(t.userId),
}));

export const examSubjects = table('exam_subjects', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  seriesId: integer('series_id').notNull(),
  userId: integer('user_id').notNull(),
  name: text('name').notNull(),
  normName: text('norm_name').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  seriesNorm: uniqueIndex('idx_exam_subjects_series_norm').on(t.seriesId, t.normName),
  series: index('idx_exam_subjects_series').on(t.seriesId),
  user: index('idx_exam_subjects_user').on(t.userId),
}));

export const exams = table('exams', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  seriesId: integer('series_id').notNull(),
  userId: integer('user_id').notNull(),
  examDate: text('exam_date').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  seriesDate: uniqueIndex('idx_exams_series_date_unique').on(t.seriesId, t.examDate),
  user: index('idx_exams_user').on(t.userId),
}));

export const examTotalScores = table('exam_total_scores', {
  examId: integer('exam_id').primaryKey(),
  seriesId: integer('series_id').notNull(),
  userId: integer('user_id').notNull(),
  score: real('score').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => ({
  seriesExam: index('idx_exam_total_scores_series').on(t.seriesId, t.examId),
}));

export const examSubjectScores = table('exam_subject_scores', {
  examId: integer('exam_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  seriesId: integer('series_id').notNull(),
  userId: integer('user_id').notNull(),
  score: real('score').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => ({
  examSubject: uniqueIndex('idx_exam_subject_scores_pk').on(t.examId, t.subjectId),
  subjectExam: index('idx_exam_subject_scores_subject').on(t.subjectId, t.examId),
  seriesExam: index('idx_exam_subject_scores_series').on(t.seriesId, t.examId),
}));

export const examSubjectPercentages = table('exam_subject_percentages', {
  examId: integer('exam_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  seriesId: integer('series_id').notNull(),
  userId: integer('user_id').notNull(),
  percentage: real('percentage').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => ({
  examSubject: uniqueIndex('idx_exam_subject_percentages_pk').on(t.examId, t.subjectId),
  subjectExam: index('idx_exam_subject_percentages_subject').on(t.subjectId, t.examId),
  seriesExam: index('idx_exam_subject_percentages_series').on(t.seriesId, t.examId),
}));

export const examInteractions = table('exam_interactions', {
  userId: integer('user_id').notNull(),
  chatId: integer('chat_id').notNull(),
  stateJson: text('state_json').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => ({
  userChat: uniqueIndex('idx_exam_interactions_user_chat').on(t.userId, t.chatId),
}));


// Per-user HTML report theme. Absence of a row falls back to current/dark.
export const userThemePreferences = table('user_theme_preferences', {
  userId: integer('user_id').primaryKey(),
  theme: text('theme').notNull(),
  colorMode: text('color_mode').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
