"""SQLite database connection, PRAGMA setup, and schema initialization."""

from __future__ import annotations

import os
import sqlite3
from collections.abc import Generator
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_DB_PATH = Path(__file__).resolve().parents[2] / "data" / "gym.db"

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS training_days (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    is_active   INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS exercises (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    training_day_id INTEGER NOT NULL REFERENCES training_days(id) ON DELETE RESTRICT,
    name            TEXT    NOT NULL,
    target_sets     INTEGER NOT NULL DEFAULT 3,
    target_reps     TEXT    NOT NULL DEFAULT '8-12',
    default_weight  REAL,
    rest_seconds    INTEGER NOT NULL DEFAULT 90,
    notes           TEXT,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    is_archived     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS workout_sessions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    training_day_id     INTEGER NOT NULL REFERENCES training_days(id) ON DELETE RESTRICT,
    day_name_snapshot   TEXT    NOT NULL,
    started_at          TEXT    NOT NULL,
    ended_at            TEXT,
    status              TEXT    NOT NULL CHECK (status IN ('in_progress', 'completed', 'abandoned')),
    notes               TEXT
);

CREATE TABLE IF NOT EXISTS exercise_logs (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id              INTEGER NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
    exercise_id             INTEGER REFERENCES exercises(id) ON DELETE SET NULL,
    exercise_name_snapshot  TEXT    NOT NULL,
    set_number              INTEGER NOT NULL,
    reps_done               INTEGER,
    weight_used             REAL,
    is_completed            INTEGER NOT NULL DEFAULT 0,
    completed_at            TEXT,
    UNIQUE(session_id, exercise_id, set_number)
);

CREATE INDEX IF NOT EXISTS idx_exercises_day ON exercises(training_day_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_sessions_started ON workout_sessions(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_logs_session ON exercise_logs(session_id);
CREATE INDEX IF NOT EXISTS idx_logs_exercise ON exercise_logs(exercise_id, completed_at DESC);
"""


def get_db_path() -> Path:
    """Resolve the SQLite file path from DB_PATH env var or default location."""
    raw = os.environ.get("DB_PATH")
    path = Path(raw) if raw else DEFAULT_DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def create_connection(db_path: str | Path | None = None) -> sqlite3.Connection:
    """Open a SQLite connection with foreign keys, WAL mode, and row factory enabled."""
    target = Path(db_path) if db_path is not None else get_db_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    return conn


def init_db(db_path: str | Path | None = None) -> None:
    """Initialize tables and indexes if they do not already exist."""
    conn = create_connection(db_path)
    try:
        conn.executescript(SCHEMA_SQL)
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.commit()
    finally:
        conn.close()


def get_db() -> Generator[sqlite3.Connection, None, None]:
    """FastAPI dependency yielding a configured SQLite connection."""
    conn = create_connection()
    try:
        yield conn
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format with trailing Z."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso_utc(ts: str) -> datetime:
    """Parse an ISO-8601 UTC timestamp string into an aware datetime."""
    dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)
