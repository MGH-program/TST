-- Preserve a member's pre-study tag while the bot temporarily shows the study status.
ALTER TABLE active_timers ADD COLUMN member_tag_backup TEXT;
