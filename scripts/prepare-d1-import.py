#!/usr/bin/env python3
"""Read a Wrangler D1 SQL export and build safe, small Telegram Serverless import batches."""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

TABLE_COLUMNS = {
    "users": ["telegram_id", "first_name", "private_chat", "created_at", "updated_at"],
    "subjects": ["id", "user_id", "name", "norm_name", "created_at"],
    "sessions": ["id", "user_id", "subject_id", "subject_name", "norm_name", "started_at", "ended_at", "duration_s", "study_date", "created_at", "chat_id", "split_key"],
    "active_timers": ["user_id", "subject_id", "subject_name", "norm_name", "started_at", "chat_id", "member_tag_backup", "session_started_at"],
    "daily_reports": ["user_id", "report_date", "sent_at"],
    "processed_updates": ["update_id", "processed_at"],
    "exam_series": ["id", "user_id", "name", "norm_name", "created_at"],
    "exam_subjects": ["id", "series_id", "user_id", "name", "norm_name", "created_at"],
    "exams": ["id", "series_id", "user_id", "exam_date", "created_at"],
    "exam_total_scores": ["exam_id", "series_id", "user_id", "score", "updated_at"],
    "exam_subject_scores": ["exam_id", "subject_id", "series_id", "user_id", "score", "updated_at"],
    "exam_subject_percentages": ["exam_id", "subject_id", "series_id", "user_id", "percentage", "updated_at"],
    "exam_interactions": ["user_id", "chat_id", "state_json", "updated_at"],
    "user_theme_preferences": ["user_id", "theme", "color_mode", "updated_at"],
}


def json_bytes(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sql_export", type=Path, help="Wrangler D1 export .sql file")
    parser.add_argument("--out", type=Path, default=Path("migration-data"), help="Output folder")
    parser.add_argument("--max-payload", type=int, default=3000, help="Maximum raw JSON bytes per import batch")
    args = parser.parse_args()

    if not args.sql_export.is_file():
        parser.error(f"SQL export not found: {args.sql_export}")
    if args.max_payload < 500 or args.max_payload > 6000:
        parser.error("--max-payload must be between 500 and 6000 bytes to stay below Windows CMD limits")

    sql_text = args.sql_export.read_text(encoding="utf-8-sig")
    db = sqlite3.connect(":memory:")
    try:
        db.executescript(sql_text)
    except sqlite3.Error as exc:
        print(f"Could not load the D1 export into SQLite: {exc}", file=sys.stderr)
        print("Keep the original SQL export unchanged and inspect its first reported statement.", file=sys.stderr)
        return 2

    args.out.mkdir(parents=True, exist_ok=True)
    for old in args.out.glob("*.json"):
        old.unlink()

    manifest: dict[str, object] = {
        "format": 1,
        "source": args.sql_export.name,
        "tables": {},
    }

    for table, columns in TABLE_COLUMNS.items():
        exists = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()
        if not exists:
            print(f"Missing required source table: {table}", file=sys.stderr)
            return 3

        source_columns = {row[1] for row in db.execute(f'PRAGMA table_info("{table}")')}
        selected = [column for column in columns if column in source_columns]
        source_has_split_key = table == "sessions" and "split_key" in source_columns
        if table == "sessions" and not source_has_split_key:
            # Older D1 databases predate the crash-safe split marker. The new
            # column exists in the target schema and is NULL for old rows.
            selected = [column for column in columns if column != "split_key"]
        missing_required = [column for column in columns if column not in selected and not (table == "sessions" and column == "split_key")]
        if missing_required:
            print(f"Table {table} is missing columns: {', '.join(missing_required)}", file=sys.stderr)
            return 4

        quoted_columns = ", ".join(f'"{column}"' for column in selected)
        rows = [dict(zip(selected, row)) for row in db.execute(f'SELECT {quoted_columns} FROM "{table}"')]
        if table == "sessions" and not source_has_split_key:
            for row in rows:
                row["split_key"] = None

        table_files = []
        chunk: list[dict[str, object]] = []
        chunk_no = 0

        def flush() -> None:
            nonlocal chunk_no, chunk
            if not chunk:
                return
            chunk_no += 1
            filename = f"{table}-{chunk_no:05d}.json"
            payload = {"table": table, "rows": chunk}
            (args.out / filename).write_bytes(json_bytes(payload))
            table_files.append(filename)
            chunk = []

        for row in rows:
            candidate = chunk + [row]
            encoded = json_bytes({"table": table, "rows": candidate})
            if chunk and len(encoded) > args.max_payload:
                flush()
                candidate = [row]
                encoded = json_bytes({"table": table, "rows": candidate})
            if len(encoded) > args.max_payload:
                print(f"A single row in {table} is larger than --max-payload; increase --max-payload carefully.", file=sys.stderr)
                return 5
            chunk = candidate
        flush()

        table_info: dict[str, object] = {"count": len(rows), "batches": table_files}
        if table == "sessions":
            table_info["duration_s_sum"] = sum(int(row.get("duration_s") or 0) for row in rows)
            table_info["min_started_at"] = min((int(row["started_at"]) for row in rows), default=None)
            table_info["max_ended_at"] = max((int(row["ended_at"]) for row in rows), default=None)
        manifest["tables"][table] = table_info
        print(f"{table:26} {len(rows):8} rows   {len(table_files):5} batches")

    manifest_path = args.out / "manifest.json"
    manifest_path.write_bytes(json_bytes(manifest))
    print(f"\nManifest: {manifest_path.resolve()}")
    print("The generated JSON batches contain data only; the target schema is created separately by tgcloud migrate.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
