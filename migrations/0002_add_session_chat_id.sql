-- Preserve the Telegram chat where each study session was started.
-- Existing sessions remain NULL because their original chat cannot be inferred.
ALTER TABLE sessions ADD COLUMN chat_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_sessions_chat_date ON sessions (chat_id, study_date);
