-- Keep the original start time of the currently running study session.
-- started_at may move at local midnight to split daily statistics, while
-- session_started_at remains unchanged until the timer is stopped/restarted.
ALTER TABLE active_timers ADD COLUMN session_started_at INTEGER;

-- Backfill active timers. If cron already split a timer at midnight, follow
-- contiguous finished segments backwards so existing running timers retain
-- their original start where that history is available.
WITH RECURSIVE timer_chain(user_id, start_at, subject_id, chat_id) AS (
    SELECT user_id, started_at, subject_id, chat_id
    FROM active_timers
    UNION
    SELECT chain.user_id, s.started_at, chain.subject_id, chain.chat_id
    FROM timer_chain AS chain
    JOIN sessions AS s
      ON s.user_id = chain.user_id
     AND s.ended_at = chain.start_at
     AND s.subject_id IS chain.subject_id
     AND s.chat_id IS chain.chat_id
    WHERE s.duration_s > 0
)
UPDATE active_timers
SET session_started_at = (
    SELECT MIN(timer_chain.start_at)
    FROM timer_chain
    WHERE timer_chain.user_id = active_timers.user_id
);
