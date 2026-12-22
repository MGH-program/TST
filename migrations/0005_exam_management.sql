-- Exam management: isolated exam series, subjects, exams and results per Telegram user.

CREATE TABLE IF NOT EXISTS exam_series (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL,
    name        TEXT NOT NULL,
    norm_name   TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    UNIQUE (user_id, norm_name),
    FOREIGN KEY (user_id) REFERENCES users(telegram_id)
);
CREATE INDEX IF NOT EXISTS idx_exam_series_user ON exam_series(user_id);

CREATE TABLE IF NOT EXISTS exam_subjects (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    series_id   INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    name        TEXT NOT NULL,
    norm_name   TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    UNIQUE (series_id, norm_name),
    FOREIGN KEY (series_id) REFERENCES exam_series(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(telegram_id)
);
CREATE INDEX IF NOT EXISTS idx_exam_subjects_series ON exam_subjects(series_id);
CREATE INDEX IF NOT EXISTS idx_exam_subjects_user ON exam_subjects(user_id);

CREATE TABLE IF NOT EXISTS exams (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    series_id   INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    exam_date   TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    UNIQUE (series_id, exam_date),
    FOREIGN KEY (series_id) REFERENCES exam_series(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(telegram_id)
);
CREATE INDEX IF NOT EXISTS idx_exams_series_date ON exams(series_id, exam_date);
CREATE INDEX IF NOT EXISTS idx_exams_user ON exams(user_id);

CREATE TABLE IF NOT EXISTS exam_total_scores (
    exam_id     INTEGER PRIMARY KEY,
    series_id   INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    score       REAL NOT NULL,
    updated_at  INTEGER NOT NULL,
    FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE,
    FOREIGN KEY (series_id) REFERENCES exam_series(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(telegram_id)
);
CREATE INDEX IF NOT EXISTS idx_exam_total_scores_series ON exam_total_scores(series_id, exam_id);

CREATE TABLE IF NOT EXISTS exam_subject_scores (
    exam_id     INTEGER NOT NULL,
    subject_id  INTEGER NOT NULL,
    series_id   INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    score       REAL NOT NULL,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (exam_id, subject_id),
    FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES exam_subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (series_id) REFERENCES exam_series(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(telegram_id)
);
CREATE INDEX IF NOT EXISTS idx_exam_subject_scores_subject ON exam_subject_scores(subject_id, exam_id);
CREATE INDEX IF NOT EXISTS idx_exam_subject_scores_series ON exam_subject_scores(series_id, exam_id);

CREATE TABLE IF NOT EXISTS exam_subject_percentages (
    exam_id     INTEGER NOT NULL,
    subject_id  INTEGER NOT NULL,
    series_id   INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    percentage  REAL NOT NULL,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (exam_id, subject_id),
    FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE,
    FOREIGN KEY (subject_id) REFERENCES exam_subjects(id) ON DELETE CASCADE,
    FOREIGN KEY (series_id) REFERENCES exam_series(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(telegram_id)
);
CREATE INDEX IF NOT EXISTS idx_exam_subject_percentages_subject ON exam_subject_percentages(subject_id, exam_id);
CREATE INDEX IF NOT EXISTS idx_exam_subject_percentages_series ON exam_subject_percentages(series_id, exam_id);

-- Short-lived text/callback workflow state. It is replaced atomically and
-- deliberately contains no exam data; all saved values live in the tables above.
CREATE TABLE IF NOT EXISTS exam_interactions (
    user_id     INTEGER NOT NULL,
    chat_id     INTEGER NOT NULL,
    state_json  TEXT NOT NULL,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (user_id, chat_id),
    FOREIGN KEY (user_id) REFERENCES users(telegram_id)
);
