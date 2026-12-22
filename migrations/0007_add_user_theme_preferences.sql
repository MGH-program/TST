-- Per-user HTML report appearance. Existing users are not backfilled: absence
-- of a row intentionally means the original YPTT appearance (current/dark).
CREATE TABLE IF NOT EXISTS user_theme_preferences (
    user_id     INTEGER PRIMARY KEY,
    theme       TEXT NOT NULL DEFAULT 'current',
    color_mode  TEXT NOT NULL DEFAULT 'dark',
    updated_at  INTEGER NOT NULL
);
