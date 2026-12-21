"""User workout execution endpoints: recommendation, start, idempotent logs, finish."""

from __future__ import annotations

import re
import sqlite3
from dataclasses import dataclass, field

from fastapi import APIRouter, Depends, HTTPException, status

from app.database import get_db, parse_iso_utc, utc_now_iso
from app.schemas import (
    ExerciseLogBatchResponse,
    ExerciseLogBatchUpsertRequest,
    ExerciseLogResponse,
    ExerciseWithHistoryResponse,
    FinishWorkoutRequest,
    LastCompletedSessionBrief,
    NextWorkoutResponse,
    StartWorkoutRequest,
    TrainingDayWithHistoryResponse,
    WorkoutExerciseMeta,
    WorkoutSessionResponse,
    WorkoutSummaryResponse,
)

router = APIRouter(prefix="/api/workouts", tags=["workouts"])

_LEADING_INT_RE = re.compile(r"^\s*(\d+)")


@dataclass
class _ExerciseLastHistory:
    last_weight: float | None = None
    last_reps: int | None = None
    last_completed_at: str | None = None
    per_set: dict[int, tuple[float | None, int | None]] = field(default_factory=dict)


def _parse_default_reps(target_reps: str) -> int | None:
    match = _LEADING_INT_RE.match(target_reps)
    return int(match.group(1)) if match else None


def _get_exercise_last_history(
    conn: sqlite3.Connection,
    exercise_ids: list[int],
    *,
    exclude_session_id: int | None = None,
) -> dict[int, _ExerciseLastHistory]:
    """Fetch last completed session's set logs for each exercise_id."""
    if not exercise_ids:
        return {}

    placeholders = ",".join("?" for _ in exercise_ids)
    params: list[object] = list(exercise_ids)
    exclude_clause = ""
    if exclude_session_id is not None:
        exclude_clause = "AND s.id != ?"
        params.append(exclude_session_id)

    rows = conn.execute(
        f"""
        SELECT
            l.exercise_id,
            l.session_id,
            l.set_number,
            l.weight_used,
            l.reps_done,
            COALESCE(l.completed_at, s.ended_at, s.started_at) AS effective_ts
        FROM exercise_logs l
        JOIN workout_sessions s ON s.id = l.session_id
        WHERE s.status = 'completed'
          AND l.is_completed = 1
          AND l.exercise_id IN ({placeholders})
          {exclude_clause}
        ORDER BY COALESCE(s.ended_at, s.started_at) DESC, s.id DESC, l.set_number ASC
        """,
        params,
    ).fetchall()

    latest_session_per_ex: dict[int, int] = {}
    history: dict[int, _ExerciseLastHistory] = {}

    for row in rows:
        ex_id = int(row["exercise_id"])
        sess_id = int(row["session_id"])
        if ex_id not in latest_session_per_ex:
            latest_session_per_ex[ex_id] = sess_id
            history[ex_id] = _ExerciseLastHistory()
        if latest_session_per_ex[ex_id] != sess_id:
            continue

        entry = history[ex_id]
        set_num = int(row["set_number"])
        weight = row["weight_used"]
        reps = row["reps_done"]
        entry.per_set[set_num] = (weight, reps)
        # Most recent completed set in that latest session becomes summary last_weight/last_reps
        if weight is not None:
            entry.last_weight = float(weight)
        if reps is not None:
            entry.last_reps = int(reps)
        entry.last_completed_at = row["effective_ts"]

    return history


def _row_to_log(row: sqlite3.Row) -> ExerciseLogResponse:
    return ExerciseLogResponse(
        id=row["id"],
        session_id=row["session_id"],
        exercise_id=row["exercise_id"],
        exercise_name_snapshot=row["exercise_name_snapshot"],
        set_number=row["set_number"],
        reps_done=row["reps_done"],
        weight_used=row["weight_used"],
        is_completed=bool(row["is_completed"]),
        completed_at=row["completed_at"],
    )


def _build_session_response(conn: sqlite3.Connection, session_row: sqlite3.Row) -> WorkoutSessionResponse:
    session_id = int(session_row["id"])
    log_rows = conn.execute(
        """
        SELECT id, session_id, exercise_id, exercise_name_snapshot,
               set_number, reps_done, weight_used, is_completed, completed_at
        FROM exercise_logs
        WHERE session_id = ?
        ORDER BY id ASC
        """,
        (session_id,),
    ).fetchall()
    logs = [_row_to_log(r) for r in log_rows]

    # Collect exercise IDs present in logs plus any active exercises on the day
    log_ex_ids = [l.exercise_id for l in logs if l.exercise_id is not None]
    unique_ex_ids = list(dict.fromkeys(log_ex_ids))

    ex_meta_map: dict[int, sqlite3.Row] = {}
    if unique_ex_ids:
        placeholders = ",".join("?" for _ in unique_ex_ids)
        ex_rows = conn.execute(
            f"""
            SELECT id, name, target_sets, target_reps, default_weight, rest_seconds, notes, sort_order
            FROM exercises
            WHERE id IN ({placeholders})
            """,
            unique_ex_ids,
        ).fetchall()
        ex_meta_map = {int(r["id"]): r for r in ex_rows}

    history_map = _get_exercise_last_history(conn, unique_ex_ids, exclude_session_id=session_id)

    # Preserve distinct exercises in workout order
    exercises_meta: list[WorkoutExerciseMeta] = []
    seen_keys: set[tuple[int | None, str]] = set()
    for log in logs:
        key = (log.exercise_id, log.exercise_name_snapshot if log.exercise_id is None else "")
        if key in seen_keys:
            continue
        seen_keys.add(key)

        ex_row = ex_meta_map.get(log.exercise_id) if log.exercise_id is not None else None
        hist = history_map.get(log.exercise_id) if log.exercise_id is not None else None
        set_count_in_logs = sum(
            1 for item in logs if item.exercise_id == log.exercise_id and (log.exercise_id is not None or item.exercise_name_snapshot == log.exercise_name_snapshot)
        )

        if ex_row is not None:
            exercises_meta.append(
                WorkoutExerciseMeta(
                    exercise_id=int(ex_row["id"]),
                    name=log.exercise_name_snapshot,
                    target_sets=int(ex_row["target_sets"]),
                    target_reps=ex_row["target_reps"],
                    default_weight=ex_row["default_weight"],
                    rest_seconds=int(ex_row["rest_seconds"]),
                    notes=ex_row["notes"],
                    sort_order=int(ex_row["sort_order"]),
                    last_weight=hist.last_weight if hist else None,
                    last_reps=hist.last_reps if hist else None,
                )
            )
        else:
            exercises_meta.append(
                WorkoutExerciseMeta(
                    exercise_id=log.exercise_id,
                    name=log.exercise_name_snapshot,
                    target_sets=max(set_count_in_logs, 1),
                    target_reps="8-12",
                    default_weight=None,
                    rest_seconds=90,
                    notes=None,
                    sort_order=len(exercises_meta),
                    last_weight=None,
                    last_reps=None,
                )
            )

    exercises_meta.sort(key=lambda e: (e.sort_order, e.exercise_id or 0))
    order_lookup = {e.exercise_id: idx for idx, e in enumerate(exercises_meta)}
    logs.sort(key=lambda l: (order_lookup.get(l.exercise_id, 9999), l.set_number, l.id))

    return WorkoutSessionResponse(
        id=session_id,
        training_day_id=int(session_row["training_day_id"]),
        day_name_snapshot=session_row["day_name_snapshot"],
        started_at=session_row["started_at"],
        ended_at=session_row["ended_at"],
        status=session_row["status"],
        notes=session_row["notes"],
        logs=logs,
        exercises=exercises_meta,
    )


def _compute_session_summary(conn: sqlite3.Connection, session_row: sqlite3.Row) -> WorkoutSummaryResponse:
    session_id = int(session_row["id"])
    logs = conn.execute(
        "SELECT reps_done, weight_used, is_completed FROM exercise_logs WHERE session_id = ?",
        (session_id,),
    ).fetchall()

    started_dt = parse_iso_utc(session_row["started_at"])
    ended_iso = session_row["ended_at"] or utc_now_iso()
    ended_dt = parse_iso_utc(ended_iso)
    duration_minutes = max(0.0, round((ended_dt - started_dt).total_seconds() / 60.0, 1))

    total_sets = len(logs)
    completed_logs = [l for l in logs if l["is_completed"]]
    completed_sets = len(completed_logs)
    completion_rate = round((completed_sets / total_sets) * 100.0, 1) if total_sets > 0 else 0.0
    total_volume = round(
        sum((l["reps_done"] or 0) * (l["weight_used"] or 0.0) for l in completed_logs),
        2,
    )
    total_reps = sum(int(l["reps_done"] or 0) for l in completed_logs)

    return WorkoutSummaryResponse(
        id=session_id,
        training_day_id=int(session_row["training_day_id"]),
        day_name_snapshot=session_row["day_name_snapshot"],
        started_at=session_row["started_at"],
        ended_at=ended_iso,
        status=session_row["status"],
        notes=session_row["notes"],
        duration_minutes=duration_minutes,
        completed_sets=completed_sets,
        total_sets=total_sets,
        completion_rate=completion_rate,
        total_volume=total_volume,
        total_reps=total_reps,
    )


@router.get("/active", response_model=WorkoutSessionResponse | None)
def get_active_workout(conn: sqlite3.Connection = Depends(get_db)) -> WorkoutSessionResponse | None:
    """Return the current in_progress workout session with its logs, or null."""
    row = conn.execute(
        """
        SELECT * FROM workout_sessions
        WHERE status = 'in_progress'
        ORDER BY started_at DESC, id DESC
        LIMIT 1
        """
    ).fetchone()
    if row is None:
        return None
    return _build_session_response(conn, row)


@router.get("/next", response_model=NextWorkoutResponse)
def get_next_workout(conn: sqlite3.Connection = Depends(get_db)) -> NextWorkoutResponse:
    """Determine the next recommended training day in sequential rotation and enrich exercises with history."""
    day_rows = conn.execute(
        """
        SELECT id, name, sort_order, is_active, created_at
        FROM training_days
        WHERE is_active = 1
        ORDER BY sort_order ASC, id ASC
        """
    ).fetchall()

    last_completed_row = conn.execute(
        """
        SELECT id, training_day_id, day_name_snapshot, started_at, ended_at
        FROM workout_sessions
        WHERE status = 'completed'
        ORDER BY COALESCE(ended_at, started_at) DESC, id DESC
        LIMIT 1
        """
    ).fetchone()

    last_completed_brief = (
        LastCompletedSessionBrief(
            id=int(last_completed_row["id"]),
            training_day_id=int(last_completed_row["training_day_id"]),
            day_name_snapshot=last_completed_row["day_name_snapshot"],
            started_at=last_completed_row["started_at"],
            ended_at=last_completed_row["ended_at"],
        )
        if last_completed_row is not None
        else None
    )

    if not day_rows:
        return NextWorkoutResponse(
            recommended_day=None,
            days=[],
            last_completed_session=last_completed_brief,
        )

    day_ids = [int(r["id"]) for r in day_rows]
    placeholders = ",".join("?" for _ in day_ids)
    ex_rows = conn.execute(
        f"""
        SELECT id, training_day_id, name, target_sets, target_reps,
               default_weight, rest_seconds, notes, sort_order, is_archived
        FROM exercises
        WHERE training_day_id IN ({placeholders}) AND is_archived = 0
        ORDER BY sort_order ASC, id ASC
        """,
        day_ids,
    ).fetchall()

    all_ex_ids = [int(r["id"]) for r in ex_rows]
    history_map = _get_exercise_last_history(conn, all_ex_ids)

    exercises_by_day: dict[int, list[ExerciseWithHistoryResponse]] = {d_id: [] for d_id in day_ids}
    for ex_row in ex_rows:
        ex_id = int(ex_row["id"])
        hist = history_map.get(ex_id)
        exercises_by_day[int(ex_row["training_day_id"])].append(
            ExerciseWithHistoryResponse(
                id=ex_id,
                training_day_id=int(ex_row["training_day_id"]),
                name=ex_row["name"],
                target_sets=int(ex_row["target_sets"]),
                target_reps=ex_row["target_reps"],
                default_weight=ex_row["default_weight"],
                rest_seconds=int(ex_row["rest_seconds"]),
                notes=ex_row["notes"],
                sort_order=int(ex_row["sort_order"]),
                is_archived=bool(ex_row["is_archived"]),
                last_weight=hist.last_weight if hist else None,
                last_reps=hist.last_reps if hist else None,
                last_completed_at=hist.last_completed_at if hist else None,
            )
        )

    enriched_days = [
        TrainingDayWithHistoryResponse(
            id=int(row["id"]),
            name=row["name"],
            sort_order=int(row["sort_order"]),
            is_active=bool(row["is_active"]),
            created_at=row["created_at"],
            exercises=exercises_by_day.get(int(row["id"]), []),
        )
        for row in day_rows
    ]

    # Sequential rotation with wrap-around
    recommended = enriched_days[0]
    if last_completed_row is not None:
        last_day_id = int(last_completed_row["training_day_id"])
        active_id_list = [d.id for d in enriched_days]
        if last_day_id in active_id_list:
            idx = active_id_list.index(last_day_id)
            recommended = enriched_days[(idx + 1) % len(enriched_days)]
        else:
            # Last completed training day was archived; advance past its sort_order or wrap to Day 1
            archived_day = conn.execute(
                "SELECT id, sort_order FROM training_days WHERE id = ?",
                (last_day_id,),
            ).fetchone()
            if archived_day is not None:
                arch_key = (int(archived_day["sort_order"]), int(archived_day["id"]))
                for candidate in enriched_days:
                    if (candidate.sort_order, candidate.id) > arch_key:
                        recommended = candidate
                        break

    return NextWorkoutResponse(
        recommended_day=recommended,
        days=enriched_days,
        last_completed_session=last_completed_brief,
    )


@router.post("/start", response_model=WorkoutSessionResponse, status_code=status.HTTP_201_CREATED)
def start_workout(
    payload: StartWorkoutRequest,
    conn: sqlite3.Connection = Depends(get_db),
) -> WorkoutSessionResponse:
    """Start a new in_progress workout session and pre-populate target sets."""
    existing_active = conn.execute(
        "SELECT id FROM workout_sessions WHERE status = 'in_progress' LIMIT 1"
    ).fetchone()
    if existing_active is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An active workout session is already in progress. Finish or discard it first.",
        )

    day_row = conn.execute(
        "SELECT id, name FROM training_days WHERE id = ?",
        (payload.training_day_id,),
    ).fetchone()
    if day_row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Training day not found.")

    ex_rows = conn.execute(
        """
        SELECT id, name, target_sets, target_reps, default_weight, rest_seconds, notes, sort_order
        FROM exercises
        WHERE training_day_id = ? AND is_archived = 0
        ORDER BY sort_order ASC, id ASC
        """,
        (payload.training_day_id,),
    ).fetchall()

    ex_ids = [int(r["id"]) for r in ex_rows]
    history_map = _get_exercise_last_history(conn, ex_ids)
    started_at = utc_now_iso()

    with conn:
        cursor = conn.execute(
            """
            INSERT INTO workout_sessions (training_day_id, day_name_snapshot, started_at, status)
            VALUES (?, ?, ?, 'in_progress')
            """,
            (int(day_row["id"]), day_row["name"], started_at),
        )
        session_id = int(cursor.lastrowid)

        for ex_row in ex_rows:
            ex_id = int(ex_row["id"])
            hist = history_map.get(ex_id)
            fallback_reps = _parse_default_reps(ex_row["target_reps"])
            target_sets = max(int(ex_row["target_sets"]), 1)

            for set_num in range(1, target_sets + 1):
                prefill_weight: float | None = ex_row["default_weight"]
                prefill_reps: int | None = fallback_reps

                if hist is not None:
                    if set_num in hist.per_set:
                        w, r = hist.per_set[set_num]
                        prefill_weight = w if w is not None else (hist.last_weight if hist.last_weight is not None else prefill_weight)
                        prefill_reps = r if r is not None else (hist.last_reps if hist.last_reps is not None else prefill_reps)
                    else:
                        if hist.last_weight is not None:
                            prefill_weight = hist.last_weight
                        if hist.last_reps is not None:
                            prefill_reps = hist.last_reps

                conn.execute(
                    """
                    INSERT INTO exercise_logs (
                        session_id, exercise_id, exercise_name_snapshot,
                        set_number, reps_done, weight_used, is_completed, completed_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, 0, NULL)
                    """,
                    (
                        session_id,
                        ex_id,
                        ex_row["name"],
                        set_num,
                        prefill_reps,
                        prefill_weight,
                    ),
                )

    session_row = conn.execute("SELECT * FROM workout_sessions WHERE id = ?", (session_id,)).fetchone()
    return _build_session_response(conn, session_row)


@router.patch("/{session_id}/logs", response_model=ExerciseLogBatchResponse)
def upsert_workout_logs(
    session_id: int,
    payload: ExerciseLogBatchUpsertRequest,
    conn: sqlite3.Connection = Depends(get_db),
) -> ExerciseLogBatchResponse:
    """Idempotently upsert set logs for an active workout session (safe for offline retry queues)."""
    session_row = conn.execute(
        "SELECT id, status FROM workout_sessions WHERE id = ?",
        (session_id,),
    ).fetchone()
    if session_row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout session not found.")
    if session_row["status"] != "in_progress":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot modify logs for a {session_row['status']} session.",
        )

    if payload.logs:
        ex_ids = list({item.exercise_id for item in payload.logs})
        placeholders = ",".join("?" for _ in ex_ids)
        ex_rows = conn.execute(
            f"SELECT id, name FROM exercises WHERE id IN ({placeholders})",
            ex_ids,
        ).fetchall()
        ex_name_map = {int(r["id"]): r["name"] for r in ex_rows}

        existing_log_names = conn.execute(
            f"""
            SELECT DISTINCT exercise_id, exercise_name_snapshot
            FROM exercise_logs
            WHERE session_id = ? AND exercise_id IN ({placeholders})
            """,
            [session_id, *ex_ids],
        ).fetchall()
        snapshot_map = {int(r["exercise_id"]): r["exercise_name_snapshot"] for r in existing_log_names}

        missing_ids = [eid for eid in ex_ids if eid not in ex_name_map and eid not in snapshot_map]
        if missing_ids:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Unknown exercise_id(s): {missing_ids}",
            )

        now_iso = utc_now_iso()
        with conn:
            for item in payload.logs:
                snapshot_name = snapshot_map.get(item.exercise_id) or ex_name_map[item.exercise_id]
                completed_at = (item.completed_at or now_iso) if item.is_completed else None
                conn.execute(
                    """
                    INSERT INTO exercise_logs (
                        session_id, exercise_id, exercise_name_snapshot,
                        set_number, reps_done, weight_used, is_completed, completed_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(session_id, exercise_id, set_number) DO UPDATE SET
                        reps_done = excluded.reps_done,
                        weight_used = excluded.weight_used,
                        is_completed = excluded.is_completed,
                        completed_at = excluded.completed_at
                    """,
                    (
                        session_id,
                        item.exercise_id,
                        snapshot_name,
                        item.set_number,
                        item.reps_done,
                        item.weight_used,
                        1 if item.is_completed else 0,
                        completed_at,
                    ),
                )

    updated_rows = conn.execute(
        """
        SELECT id, session_id, exercise_id, exercise_name_snapshot,
               set_number, reps_done, weight_used, is_completed, completed_at
        FROM exercise_logs
        WHERE session_id = ?
        ORDER BY exercise_id ASC, set_number ASC, id ASC
        """,
        (session_id,),
    ).fetchall()

    return ExerciseLogBatchResponse(
        session_id=session_id,
        logs=[_row_to_log(r) for r in updated_rows],
    )


@router.delete("/{session_id}/logs/{exercise_id}/{set_number}", response_model=ExerciseLogBatchResponse)
def delete_bonus_workout_log(
    session_id: int,
    exercise_id: int,
    set_number: int,
    conn: sqlite3.Connection = Depends(get_db),
) -> ExerciseLogBatchResponse:
    """Idempotently remove a bonus set (set_number > target_sets) from an in_progress session."""
    session_row = conn.execute(
        "SELECT id, status FROM workout_sessions WHERE id = ?",
        (session_id,),
    ).fetchone()
    if session_row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout session not found.")
    if session_row["status"] != "in_progress":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot modify logs for a {session_row['status']} session.",
        )

    ex_row = conn.execute(
        "SELECT target_sets FROM exercises WHERE id = ?",
        (exercise_id,),
    ).fetchone()
    min_protected_sets = int(ex_row["target_sets"]) if ex_row is not None else 1
    if set_number <= min_protected_sets:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only bonus sets beyond the exercise's target sets can be removed.",
        )

    with conn:
        conn.execute(
            """
            DELETE FROM exercise_logs
            WHERE session_id = ? AND exercise_id = ? AND set_number = ?
            """,
            (session_id, exercise_id, set_number),
        )

    updated_rows = conn.execute(
        """
        SELECT id, session_id, exercise_id, exercise_name_snapshot,
               set_number, reps_done, weight_used, is_completed, completed_at
        FROM exercise_logs
        WHERE session_id = ?
        ORDER BY exercise_id ASC, set_number ASC, id ASC
        """,
        (session_id,),
    ).fetchall()

    return ExerciseLogBatchResponse(
        session_id=session_id,
        logs=[_row_to_log(r) for r in updated_rows],
    )


@router.post("/{session_id}/finish", response_model=WorkoutSummaryResponse)
def finish_workout(
    session_id: int,
    payload: FinishWorkoutRequest,
    conn: sqlite3.Connection = Depends(get_db),
) -> WorkoutSummaryResponse:
    """Finish (complete or abandon) an active workout session and return summary metrics."""
    session_row = conn.execute(
        "SELECT * FROM workout_sessions WHERE id = ?",
        (session_id,),
    ).fetchone()
    if session_row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout session not found.")

    if session_row["status"] != "in_progress":
        # Allow idempotent retry if already finished with the same status
        if session_row["status"] == payload.status:
            return _compute_session_summary(conn, session_row)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Workout session is already {session_row['status']}.",
        )

    ended_at = utc_now_iso()
    notes = payload.notes if "notes" in payload.model_fields_set else session_row["notes"]

    conn.execute(
        """
        UPDATE workout_sessions
        SET status = ?, ended_at = ?, notes = ?
        WHERE id = ?
        """,
        (payload.status, ended_at, notes, session_id),
    )
    conn.commit()

    updated_row = conn.execute("SELECT * FROM workout_sessions WHERE id = ?", (session_id,)).fetchone()
    return _compute_session_summary(conn, updated_row)
