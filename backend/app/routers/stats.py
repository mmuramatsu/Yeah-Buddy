"""Statistics, exercise progression history, and Admin JSON/SQLite backup exports."""

from __future__ import annotations

import json
import os
import sqlite3
import tempfile
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from app.database import get_db, parse_iso_utc, utc_now_iso
from app.routers.days import _fetch_days_with_exercises
from app.schemas import (
    AvgDurationByDay,
    ExerciseProgressPoint,
    ExerciseSetDetail,
    RecentSessionItem,
    RoutineImportRequest,
    RoutineImportResponse,
    StatsSummaryResponse,
    TrackableExerciseItem,
    WorkoutDateEntry,
)

router = APIRouter(prefix="/api", tags=["stats-and-export"])


def _get_display_tz():
    tz_name = os.environ.get("TZ")
    if tz_name:
        try:
            return ZoneInfo(tz_name)
        except (ZoneInfoNotFoundError, KeyError, ValueError):
            pass
    return datetime.now().astimezone().tzinfo or timezone.utc


def _to_local_date(iso_ts: str, tz) -> date:
    return parse_iso_utc(iso_ts).astimezone(tz).date()


def _week_monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _compute_weekly_streak(workout_dates: set[date], today: date) -> int:
    """Count consecutive ISO weeks (ending this week or last week) with >= 1 completed session."""
    if not workout_dates:
        return 0
    active_weeks = {_week_monday(d) for d in workout_dates}
    current_week = _week_monday(today)
    if current_week in active_weeks:
        cursor = current_week
    elif (current_week - timedelta(days=7)) in active_weeks:
        cursor = current_week - timedelta(days=7)
    else:
        return 0

    streak = 0
    while cursor in active_weeks:
        streak += 1
        cursor -= timedelta(days=7)
    return streak


@router.get("/stats/summary", response_model=StatsSummaryResponse)
def get_stats_summary(conn: sqlite3.Connection = Depends(get_db)) -> StatsSummaryResponse:
    """Return workout adherence metrics, average duration per day, recent sessions, and trackable exercises."""
    tz = _get_display_tz()
    today = datetime.now(tz).date()
    current_week_start = _week_monday(today)

    session_rows = conn.execute(
        """
        SELECT
            s.id,
            s.training_day_id,
            s.day_name_snapshot,
            s.started_at,
            s.ended_at,
            COUNT(l.id) AS total_sets,
            COALESCE(SUM(CASE WHEN l.is_completed = 1 THEN 1 ELSE 0 END), 0) AS completed_sets,
            COALESCE(
                SUM(CASE WHEN l.is_completed = 1 THEN COALESCE(l.reps_done, 0) * COALESCE(l.weight_used, 0.0) ELSE 0.0 END),
                0.0
            ) AS total_volume
        FROM workout_sessions s
        LEFT JOIN exercise_logs l ON l.session_id = s.id
        WHERE s.status = 'completed'
        GROUP BY s.id
        ORDER BY s.started_at DESC, s.id DESC
        """
    ).fetchall()

    total_sessions = len(session_rows)
    sessions_this_week = 0
    unique_dates: set[date] = set()
    date_map: dict[str, list[str]] = defaultdict(list)
    durations_by_day: dict[str, list[float]] = defaultdict(list)
    recent_sessions: list[RecentSessionItem] = []

    for idx, row in enumerate(session_rows):
        started_dt = parse_iso_utc(row["started_at"])
        ended_iso = row["ended_at"] or row["started_at"]
        ended_dt = parse_iso_utc(ended_iso)
        duration_min = max(0.0, round((ended_dt - started_dt).total_seconds() / 60.0, 1))

        local_d = _to_local_date(row["started_at"], tz)
        local_date_str = local_d.isoformat()
        unique_dates.add(local_d)
        date_map[local_date_str].append(row["day_name_snapshot"])

        if _week_monday(local_d) == current_week_start:
            sessions_this_week += 1

        durations_by_day[row["day_name_snapshot"]].append(duration_min)

        if idx < 20:
            total_sets = int(row["total_sets"])
            completed_sets = int(row["completed_sets"])
            completion_rate = round((completed_sets / total_sets) * 100.0, 1) if total_sets > 0 else 0.0
            recent_sessions.append(
                RecentSessionItem(
                    id=int(row["id"]),
                    training_day_id=int(row["training_day_id"]),
                    day_name=row["day_name_snapshot"],
                    date=local_date_str,
                    started_at=row["started_at"],
                    ended_at=row["ended_at"],
                    duration_minutes=duration_min,
                    completed_sets=completed_sets,
                    total_sets=total_sets,
                    completion_rate=completion_rate,
                    total_volume=round(float(row["total_volume"]), 2),
                )
            )

    current_streak_weeks = _compute_weekly_streak(unique_dates, today)

    avg_duration_by_day = [
        AvgDurationByDay(
            day_name=day_name,
            avg_minutes=round(sum(vals) / len(vals), 1),
            count=len(vals),
        )
        for day_name, vals in sorted(
            durations_by_day.items(),
            key=lambda item: (-len(item[1]), item[0].lower()),
        )
    ]

    workout_dates_list = [
        WorkoutDateEntry(date=d_str, count=len(names), day_names=names)
        for d_str, names in sorted(date_map.items())
    ]

    # All exercises (including archived ones) along with how many completed sessions logged them
    ex_rows = conn.execute(
        """
        SELECT
            e.id,
            e.name,
            d.name AS day_name,
            e.is_archived,
            COUNT(DISTINCT CASE WHEN s.status = 'completed' AND l.is_completed = 1 THEN s.id END) AS sessions_count
        FROM exercises e
        JOIN training_days d ON d.id = e.training_day_id
        LEFT JOIN exercise_logs l ON l.exercise_id = e.id
        LEFT JOIN workout_sessions s ON s.id = l.session_id
        GROUP BY e.id
        ORDER BY e.is_archived ASC, d.sort_order ASC, e.sort_order ASC, e.id ASC
        """
    ).fetchall()

    trackable_exercises = [
        TrackableExerciseItem(
            id=int(r["id"]),
            name=r["name"],
            day_name=r["day_name"],
            is_archived=bool(r["is_archived"]),
            sessions_count=int(r["sessions_count"]),
        )
        for r in ex_rows
    ]

    return StatsSummaryResponse(
        total_sessions=total_sessions,
        sessions_this_week=sessions_this_week,
        current_streak_weeks=current_streak_weeks,
        avg_duration_by_day=avg_duration_by_day,
        recent_sessions=recent_sessions,
        workout_dates=workout_dates_list,
        exercises=trackable_exercises,
    )


@router.get("/stats/exercises/{exercise_id}", response_model=list[ExerciseProgressPoint])
def get_exercise_progression(
    exercise_id: int,
    conn: sqlite3.Connection = Depends(get_db),
) -> list[ExerciseProgressPoint]:
    """Return chronological per-session progression metrics for an exercise."""
    exists = conn.execute("SELECT id FROM exercises WHERE id = ?", (exercise_id,)).fetchone()
    if exists is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exercise not found.")

    tz = _get_display_tz()
    rows = conn.execute(
        """
        SELECT
            s.id AS session_id,
            s.started_at,
            l.set_number,
            l.reps_done,
            l.weight_used
        FROM exercise_logs l
        JOIN workout_sessions s ON s.id = l.session_id
        WHERE l.exercise_id = ?
          AND l.is_completed = 1
          AND s.status = 'completed'
        ORDER BY s.started_at ASC, s.id ASC, l.set_number ASC
        """,
        (exercise_id,),
    ).fetchall()

    grouped: dict[int, list[sqlite3.Row]] = defaultdict(list)
    session_order: list[int] = []
    for row in rows:
        sid = int(row["session_id"])
        if sid not in grouped:
            session_order.append(sid)
        grouped[sid].append(row)

    points: list[ExerciseProgressPoint] = []
    for sid in session_order:
        sess_rows = grouped[sid]
        started_at = sess_rows[0]["started_at"]
        local_date_str = _to_local_date(started_at, tz).isoformat()

        weights = [float(r["weight_used"]) for r in sess_rows if r["weight_used"] is not None]
        max_weight = max(weights) if weights else 0.0
        total_volume = round(
            sum((r["reps_done"] or 0) * (r["weight_used"] or 0.0) for r in sess_rows),
            2,
        )
        total_reps = sum(int(r["reps_done"] or 0) for r in sess_rows)
        sets_detail = [
            ExerciseSetDetail(
                set_number=int(r["set_number"]),
                reps_done=r["reps_done"],
                weight_used=r["weight_used"],
            )
            for r in sess_rows
        ]

        points.append(
            ExerciseProgressPoint(
                session_id=sid,
                date=local_date_str,
                started_at=started_at,
                max_weight=round(max_weight, 2),
                total_volume=total_volume,
                total_reps=total_reps,
                sets_completed=len(sess_rows),
                sets=sets_detail,
            )
        )

    return points


@router.get("/admin/export/json")
def export_json(conn: sqlite3.Connection = Depends(get_db)) -> Response:
    """Download a complete JSON export of all routines and workout history."""
    tz = _get_display_tz()
    today_str = datetime.now(tz).date().isoformat()

    def _fetch_all(table: str) -> list[dict]:
        rows = conn.execute(f"SELECT * FROM {table} ORDER BY id ASC").fetchall()
        return [dict(r) for r in rows]

    payload = {
        "app": "Yeah!Buddy",
        "exported_at": utc_now_iso(),
        "training_days": _fetch_all("training_days"),
        "exercises": _fetch_all("exercises"),
        "workout_sessions": _fetch_all("workout_sessions"),
        "exercise_logs": _fetch_all("exercise_logs"),
    }

    content = json.dumps(payload, indent=2, ensure_ascii=False)
    filename = f"yeah-buddy-export-{today_str}.json"
    return Response(
        content=content,
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _cleanup_file(path: str) -> None:
    try:
        os.unlink(path)
    except OSError:
        pass


@router.get("/admin/export/sqlite")
def export_sqlite(conn: sqlite3.Connection = Depends(get_db)) -> FileResponse:
    """Create a consistent online backup of the SQLite database and stream it as a .db file."""
    tz = _get_display_tz()
    today_str = datetime.now(tz).date().isoformat()
    filename = f"gym-backup-{today_str}.db"

    tmp = tempfile.NamedTemporaryFile(prefix="gym-backup-", suffix=".db", delete=False)
    tmp_path = tmp.name
    tmp.close()

    dest_conn = sqlite3.connect(tmp_path)
    try:
        conn.backup(dest_conn)
        dest_conn.commit()
    except Exception:
        dest_conn.close()
        _cleanup_file(tmp_path)
        raise
    else:
        dest_conn.close()

    return FileResponse(
        path=tmp_path,
        media_type="application/x-sqlite3",
        filename=filename,
        background=BackgroundTask(_cleanup_file, tmp_path),
    )


@router.post(
    "/admin/import/routines",
    response_model=RoutineImportResponse,
    status_code=status.HTTP_201_CREATED,
)
def import_routines(
    payload: RoutineImportRequest,
    conn: sqlite3.Connection = Depends(get_db),
) -> RoutineImportResponse:
    """Import training days and exercises from JSON in a single transaction.

    Supports two modes:
      - 'append': appends imported days after existing active days.
      - 'replace_active': soft-archives currently active days (preserving history) before importing.
    """
    archived_days_count = 0
    created_day_ids: list[int] = []
    imported_exercises_count = 0

    with conn:
        if payload.mode == "replace_active":
            cur = conn.execute("UPDATE training_days SET is_active = 0 WHERE is_active = 1")
            archived_days_count = cur.rowcount if cur.rowcount is not None and cur.rowcount > 0 else 0
            next_sort_order = 0
        else:
            row = conn.execute(
                "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM training_days WHERE is_active = 1"
            ).fetchone()
            next_sort_order = int(row["next_order"])

        for day_offset, day_item in enumerate(payload.days):
            day_cur = conn.execute(
                "INSERT INTO training_days (name, sort_order, is_active) VALUES (?, ?, 1)",
                (day_item.name, next_sort_order + day_offset),
            )
            day_id = int(day_cur.lastrowid)
            created_day_ids.append(day_id)

            for ex_idx, ex in enumerate(day_item.exercises):
                conn.execute(
                    """
                    INSERT INTO exercises (
                        training_day_id, name, target_sets, target_reps,
                        default_weight, rest_seconds, notes, sort_order, is_archived
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
                    """,
                    (
                        day_id,
                        ex.name,
                        ex.target_sets,
                        ex.target_reps,
                        ex.default_weight,
                        ex.rest_seconds,
                        ex.notes,
                        ex_idx,
                    ),
                )
                imported_exercises_count += 1

    created_days = [
        _fetch_days_with_exercises(conn, include_archived=False, day_id=did)[0]
        for did in created_day_ids
    ]

    return RoutineImportResponse(
        mode=payload.mode,
        archived_days_count=archived_days_count,
        imported_days_count=len(created_days),
        imported_exercises_count=imported_exercises_count,
        days=created_days,
    )
