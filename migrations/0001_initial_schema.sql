-- Study Timer Bot — initial schema for Cloudflare D1 (SQLite).
-- All timestamps are UTC epoch milliseconds.
-- study_date is a "YYYY-MM-DD" calendar day in the bot's configured timezone.

-- Users who have talked to the bot in a private chat (eligible for reports).
-- private_chat = 1 means we know the user has started the bot privately.
CREATE TABLE IF NOT EXISTS users (
    telegram_id   INTEGER PRIMARY KEY,
    first_name    TEXT,
    private_chat  INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
);

-- Subjects registered by each user. norm_name is the normalized name used for
-- case-insensitive / Persian-variant-insensitive lookups; name keeps the
-- original spelling for display. (user_id, norm_name) is unique per user.
CREATE TABLE IF NOT EXISTS subjects (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL,
    name       TEXT NOT NULL,
    norm_name  TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, norm_name)
);
CREATE INDEX IF NOT EXISTS idx_subjects_user ON subjects (user_id);

-- Finished study sessions. subject_name is a snapshot at session time, so
-- history stays intact even if the subject is deleted later.
CREATE TABLE IF NOT EXISTS sessions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL,
    subject_id   INTEGER,             -- NULL for the default "no subject" bucket
    subject_name TEXT NOT NULL,
    norm_name    TEXT NOT NULL,
    started_at   INTEGER NOT NULL,
    ended_at     INTEGER NOT NULL,
    duration_s   INTEGER NOT NULL,
    study_date   TEXT NOT NULL,
    created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_date ON sessions (user_id, study_date);
CREATE INDEX IF NOT EXISTS idx_sessions_user_started ON sessions (user_id, started_at);

-- Active timers: at most one row per user (PRIMARY KEY enforces this).
CREATE TABLE IF NOT EXISTS active_timers (
    user_id      INTEGER PRIMARY KEY,
    subject_id   INTEGER,
    subject_name TEXT NOT NULL,
    norm_name    TEXT NOT NULL,
    started_at   INTEGER NOT NULL,    -- UTC epoch ms
    chat_id      INTEGER NOT NULL     -- chat where the timer was started
);

-- Delivery record for daily reports; PRIMARY KEY (user_id, report_date) makes
-- report generation idempotent across repeated cron runs.
CREATE TABLE IF NOT EXISTS daily_reports (
    user_id     INTEGER NOT NULL,
    report_date TEXT NOT NULL,
    sent_at     INTEGER NOT NULL,
    PRIMARY KEY (user_id, report_date)
);

-- Processed Telegram update IDs to prevent duplicate processing when
-- Telegram redelivers an update.
CREATE TABLE IF NOT EXISTS processed_updates (
    update_id    INTEGER PRIMARY KEY,
    processed_at INTEGER NOT NULL
);
