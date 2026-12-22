-- A stable key makes midnight timer splitting safe without a transactional batch API.
-- NULL is used for ordinary completed sessions; SQLite permits multiple NULLs
-- in a UNIQUE index.
ALTER TABLE sessions ADD COLUMN split_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_split_key ON sessions (split_key);
