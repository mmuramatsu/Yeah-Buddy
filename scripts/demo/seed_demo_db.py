"""Seed a deterministic SQLite database with realistic workout history for README demos.

Usage:
    python scripts/demo/seed_demo_db.py [output_db_path]
"""

from __future__ import annotations

import math
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import create_connection, init_db  # noqa: E402

DEFAULT_OUTPUT = REPO_ROOT / "scripts" / "demo" / ".tmp" / "demo.db"

SPLIT = [
    {
        "name": "Push — Chest & Shoulders",
        "exercises": [
            ("Bench Press", 3, "6-8", 85.0, 90, "Pause briefly on chest"),
            ("Incline Dumbbell Press", 3, "8-10", 32.5, 90, None),
            ("Overhead Press", 3, "8-10", 52.5, 90, "Strict lockout, brace core"),
            ("Lateral Raises", 3, "12-15", 12.0, 60, "Controlled eccentric"),
            ("Tricep Rope Pushdown", 3, "10-12", 30.0, 60, None),
        ],
    },
    {
        "name": "Pull — Back & Biceps",
        "exercises": [
            ("Weighted Pull-Ups", 3, "6-8", 15.0, 120, "Full hang to chin over bar"),
            ("Barbell Row", 3, "8-10", 80.0, 90, None),
            ("Seated Cable Row", 3, "10-12", 65.0, 75, "Squeeze shoulder blades"),
            ("Face Pulls", 3, "15", 22.5, 60, None),
            ("Hammer Curls", 3, "10-12", 18.0, 60, None),
        ],
    },
    {
        "name": "Legs — Quads & Posterior",
        "exercises": [
            ("Barbell Back Squat", 3, "5-8", 115.0, 120, "Break parallel every rep"),
            ("Romanian Deadlift", 3, "8-10", 95.0, 90, None),
            ("Leg Press", 3, "10-12", 180.0, 90, None),
            ("Standing Calf Raise", 3, "12-15", 70.0, 60, "2s pause at bottom"),
        ],
    },
    {
        "name": "Upper — Strength & Arms",
        "exercises": [
            ("Incline Bench Press", 3, "6-8", 72.5, 90, None),
            ("Lat Pulldown", 3, "8-10", 70.0, 75, None),
            ("Dumbbell Shoulder Press", 3, "8-10", 26.0, 75, None),
            ("EZ-Bar Curl", 3, "10-12", 35.0, 60, "Keep elbows pinned"),
        ],
    },
]

# Weekly weekday offsets (Mon=0 .. Sun=6) over 10 weeks ending this week.
# Ensures realistic 3–4x/week cadence and strong weekly streak.
WEEK_PATTERNS = [
    [0, 2, 4],          # 10 weeks ago (3x)
    [0, 2, 4, 6],       # 9 weeks ago (4x)
    [0, 2, 4],          # 8 weeks ago (3x)
    [0, 1, 3, 5],       # 7 weeks ago (4x)
    [0, 2, 4],          # 6 weeks ago (3x)
    [0, 2, 4, 5],       # 5 weeks ago (4x)
    [0, 2, 4],          # 4 weeks ago (3x)
    [0, 2, 4, 6],       # 3 weeks ago (4x)
    [0, 2, 4],          # 2 weeks ago (3x)
    [0, 2, 4, 6],       # 1 week ago (4x)
]

BASE_REPS = {
    "6-8": [8, 7, 6],
    "5-8": [8, 7, 6],
    "8-10": [10, 9, 8],
    "10-12": [12, 11, 10],
    "12-15": [15, 14, 12],
    "15": [15, 15, 14],
}


def _round_plate(value: float, current_weight: float) -> float:
    step = 1.0 if current_weight < 20.0 else 2.5
    return max(step, round(value / step) * step)


def _format_iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _cleanup_db_files(db_path: Path) -> None:
    for suffix in ("", "-wal", "-shm"):
        candidate = Path(f"{db_path}{suffix}")
        if candidate.exists():
            candidate.unlink()


def seed(output_path: Path) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    _cleanup_db_files(output_path)
    init_db(output_path)

    conn = create_connection(output_path)
    try:
        day_ids: list[int] = []
        day_exercises: list[list[dict]] = []

        for sort_order, day in enumerate(SPLIT):
            cur = conn.execute(
                """
                INSERT INTO training_days (name, sort_order, is_active)
                VALUES (?, ?, 1)
                """,
                (day["name"], sort_order),
            )
            day_id = int(cur.lastrowid)
            day_ids.append(day_id)

            exs: list[dict] = []
            for ex_order, (name, target_sets, target_reps, default_weight, rest_sec, notes) in enumerate(
                day["exercises"]
            ):
                ex_cur = conn.execute(
                    """
                    INSERT INTO exercises (
                        training_day_id, name, target_sets, target_reps,
                        default_weight, rest_seconds, notes, sort_order, is_archived
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
                    """,
                    (day_id, name, target_sets, target_reps, default_weight, rest_sec, notes, ex_order),
                )
                exs.append(
                    {
                        "id": int(ex_cur.lastrowid),
                        "name": name,
                        "target_sets": target_sets,
                        "target_reps": target_reps,
                        "current_weight": default_weight,
                    }
                )
            day_exercises.append(exs)

        now_utc = datetime.now(timezone.utc)
        today_date = now_utc.date()
        # Most recent completed workout is strictly 2 days ago, ensuring no future dates.
        cutoff_date = today_date - timedelta(days=2)
        current_monday = today_date - timedelta(days=today_date.weekday())

        session_dates = []
        for idx, pattern in enumerate(WEEK_PATTERNS):
            weeks_ago = len(WEEK_PATTERNS) - idx
            week_monday = current_monday - timedelta(days=weeks_ago * 7)
            for weekday in pattern:
                d = week_monday + timedelta(days=weekday)
                if d <= cutoff_date:
                    session_dates.append(d)

        # Add a session 2 days ago if not already included so the heatmap shows recent activity.
        if not session_dates or session_dates[-1] < cutoff_date - timedelta(days=1):
            session_dates.append(cutoff_date)
        session_dates = sorted(set(session_dates))

        total_sessions = len(session_dates)
        # Align starting day index so the final completed session is always Day 4 ("Upper — Strength & Arms"),
        # which makes Day 1 ("Push — Chest & Shoulders") automatically selected as Recommended Next.
        num_days = len(SPLIT)
        start_offset = (num_days - (total_sessions % num_days)) % num_days

        session_notes_pool = [
            "Felt strong and locked in.",
            "Clean reps across all working sets.",
            "Slight tempo slowdown on final set — good control.",
            "New volume PR on top set!",
            "Solid session, short rest times.",
            None,
        ]

        for s_idx, sess_date in enumerate(session_dates):
            day_idx = (start_offset + s_idx) % num_days
            day_id = day_ids[day_idx]
            day_name = SPLIT[day_idx]["name"]
            exercises = day_exercises[day_idx]

            progress = s_idx / max(1, total_sessions - 1)  # 0.0 -> 1.0
            start_hour = 18 if s_idx % 2 == 0 else 7
            start_min = (s_idx * 7) % 30
            duration_min = 46 + ((s_idx * 5) % 17)  # 46..62 min

            started_dt = datetime(
                sess_date.year,
                sess_date.month,
                sess_date.day,
                start_hour,
                start_min,
                tzinfo=timezone.utc,
            )
            ended_dt = started_dt + timedelta(minutes=duration_min)
            notes = session_notes_pool[s_idx % len(session_notes_pool)] if s_idx >= total_sessions - 6 else None

            s_cur = conn.execute(
                """
                INSERT INTO workout_sessions (
                    training_day_id, day_name_snapshot, started_at, ended_at, status, notes
                )
                VALUES (?, ?, ?, ?, 'completed', ?)
                """,
                (day_id, day_name, _format_iso(started_dt), _format_iso(ended_dt), notes),
            )
            session_id = int(s_cur.lastrowid)

            set_cursor = started_dt + timedelta(minutes=4)
            for ex_idx, ex in enumerate(exercises):
                # Progressive overload: start ~17% lighter and ramp smoothly to current_weight
                # with a tiny realistic wave so charts look organic.
                base_factor = 0.83 + 0.17 * progress
                wave = 0.015 * math.sin(s_idx * 0.9 + ex_idx * 0.7) if progress < 0.95 else 0.0
                weight = _round_plate(ex["current_weight"] * (base_factor + wave), ex["current_weight"])
                if s_idx >= total_sessions - num_days:
                    weight = ex["current_weight"]

                reps_pattern = BASE_REPS.get(ex["target_reps"], [10, 9, 8])
                rep_bonus = 1 if progress > 0.65 and (s_idx + ex_idx) % 3 == 0 else 0

                for set_num in range(1, ex["target_sets"] + 1):
                    reps = reps_pattern[(set_num - 1) % len(reps_pattern)]
                    if set_num == 1 and rep_bonus:
                        reps += 1
                    set_cursor = min(ended_dt - timedelta(seconds=30), set_cursor + timedelta(minutes=2))
                    conn.execute(
                        """
                        INSERT INTO exercise_logs (
                            session_id, exercise_id, exercise_name_snapshot,
                            set_number, reps_done, weight_used, is_completed, completed_at
                        )
                        VALUES (?, ?, ?, ?, ?, ?, 1, ?)
                        """,
                        (
                            session_id,
                            ex["id"],
                            ex["name"],
                            set_num,
                            reps,
                            weight,
                            _format_iso(set_cursor),
                        ),
                    )

        conn.commit()
        print(
            f"Seeded {output_path} with {len(day_ids)} training days, "
            f"{sum(len(e) for e in day_exercises)} exercises, and {total_sessions} completed sessions."
        )
        print(f"Last completed: {SPLIT[(start_offset + total_sessions - 1) % num_days]['name']} ({session_dates[-1].isoformat()})")
        print(f"Recommended next: {SPLIT[0]['name']}")
    finally:
        conn.close()


if __name__ == "__main__":
    target = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else DEFAULT_OUTPUT
    seed(target)
