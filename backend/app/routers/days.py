"""Admin endpoints for managing Training Days and Exercises."""

from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.database import get_db
from app.schemas import (
    ExerciseCreate,
    ExerciseResponse,
    ExerciseUpdate,
    ReorderRequest,
    TrainingDayCreate,
    TrainingDayResponse,
    TrainingDayUpdate,
)

router = APIRouter(prefix="/api", tags=["days-and-exercises"])


def _row_to_exercise(row: sqlite3.Row) -> ExerciseResponse:
    return ExerciseResponse(
        id=row["id"],
        training_day_id=row["training_day_id"],
        name=row["name"],
        target_sets=row["target_sets"],
        target_reps=row["target_reps"],
        default_weight=row["default_weight"],
        rest_seconds=row["rest_seconds"],
        notes=row["notes"],
        sort_order=row["sort_order"],
        is_archived=bool(row["is_archived"]),
    )


def _fetch_days_with_exercises(
    conn: sqlite3.Connection,
    *,
    include_archived: bool = False,
    day_id: int | None = None,
) -> list[TrainingDayResponse]:
    day_conditions: list[str] = []
    day_params: list[object] = []

    if day_id is not None:
        day_conditions.append("id = ?")
        day_params.append(day_id)
    elif not include_archived:
        day_conditions.append("is_active = 1")

    where_days = f"WHERE {' AND '.join(day_conditions)}" if day_conditions else ""
    day_rows = conn.execute(
        f"""
        SELECT id, name, sort_order, is_active, created_at
        FROM training_days
        {where_days}
        ORDER BY is_active DESC, sort_order ASC, id ASC
        """,
        day_params,
    ).fetchall()

    if not day_rows:
        return []

    day_ids = [row["id"] for row in day_rows]
    placeholders = ",".join("?" for _ in day_ids)
    ex_conditions = [f"training_day_id IN ({placeholders})"]
    ex_params: list[object] = list(day_ids)

    if not include_archived:
        ex_conditions.append("is_archived = 0")

    ex_rows = conn.execute(
        f"""
        SELECT id, training_day_id, name, target_sets, target_reps,
               default_weight, rest_seconds, notes, sort_order, is_archived
        FROM exercises
        WHERE {' AND '.join(ex_conditions)}
        ORDER BY is_archived ASC, sort_order ASC, id ASC
        """,
        ex_params,
    ).fetchall()

    exercises_by_day: dict[int, list[ExerciseResponse]] = {d_id: [] for d_id in day_ids}
    for ex_row in ex_rows:
        exercises_by_day[ex_row["training_day_id"]].append(_row_to_exercise(ex_row))

    return [
        TrainingDayResponse(
            id=row["id"],
            name=row["name"],
            sort_order=row["sort_order"],
            is_active=bool(row["is_active"]),
            created_at=row["created_at"],
            exercises=exercises_by_day.get(row["id"], []),
        )
        for row in day_rows
    ]


@router.get("/days", response_model=list[TrainingDayResponse])
def list_training_days(
    include_archived: bool = Query(default=False),
    conn: sqlite3.Connection = Depends(get_db),
) -> list[TrainingDayResponse]:
    """Return ordered list of training days with their ordered exercises."""
    return _fetch_days_with_exercises(conn, include_archived=include_archived)


@router.post("/days", response_model=TrainingDayResponse, status_code=status.HTTP_201_CREATED)
def create_training_day(
    payload: TrainingDayCreate,
    conn: sqlite3.Connection = Depends(get_db),
) -> TrainingDayResponse:
    """Create a new training day."""
    sort_order = payload.sort_order
    if sort_order is None:
        row = conn.execute("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM training_days").fetchone()
        sort_order = int(row["next_order"])

    cursor = conn.execute(
        "INSERT INTO training_days (name, sort_order) VALUES (?, ?)",
        (payload.name, sort_order),
    )
    conn.commit()
    day_id = int(cursor.lastrowid)
    return _fetch_days_with_exercises(conn, include_archived=True, day_id=day_id)[0]


@router.put("/days/reorder", response_model=list[TrainingDayResponse])
def reorder_training_days(
    payload: ReorderRequest,
    conn: sqlite3.Connection = Depends(get_db),
) -> list[TrainingDayResponse]:
    """Update sort_order for training days in a single transaction."""
    ordered_ids = payload.ordered_ids
    if len(set(ordered_ids)) != len(ordered_ids):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Duplicate IDs in ordered_ids.")

    placeholders = ",".join("?" for _ in ordered_ids)
    existing = conn.execute(
        f"SELECT id FROM training_days WHERE id IN ({placeholders})",
        ordered_ids,
    ).fetchall()
    if len(existing) != len(ordered_ids):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="One or more training day IDs not found.")

    with conn:
        for index, day_id in enumerate(ordered_ids):
            conn.execute("UPDATE training_days SET sort_order = ? WHERE id = ?", (index, day_id))

    return _fetch_days_with_exercises(conn, include_archived=True)


@router.patch("/days/{day_id}", response_model=TrainingDayResponse)
def update_training_day(
    day_id: int,
    payload: TrainingDayUpdate,
    conn: sqlite3.Connection = Depends(get_db),
) -> TrainingDayResponse:
    """Update a training day's name, sort_order, or active status (soft archive/restore)."""
    existing = conn.execute("SELECT id FROM training_days WHERE id = ?", (day_id,)).fetchone()
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Training day not found.")

    updates: list[str] = []
    params: list[object] = []
    fields = payload.model_fields_set

    if "name" in fields and payload.name is not None:
        updates.append("name = ?")
        params.append(payload.name)
    if "sort_order" in fields and payload.sort_order is not None:
        updates.append("sort_order = ?")
        params.append(payload.sort_order)
    if "is_active" in fields and payload.is_active is not None:
        updates.append("is_active = ?")
        params.append(1 if payload.is_active else 0)

    if updates:
        params.append(day_id)
        conn.execute(f"UPDATE training_days SET {', '.join(updates)} WHERE id = ?", params)
        conn.commit()

    return _fetch_days_with_exercises(conn, include_archived=True, day_id=day_id)[0]


@router.post(
    "/days/{day_id}/exercises",
    response_model=ExerciseResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_exercise(
    day_id: int,
    payload: ExerciseCreate,
    conn: sqlite3.Connection = Depends(get_db),
) -> ExerciseResponse:
    """Add an exercise to a training day."""
    day = conn.execute("SELECT id FROM training_days WHERE id = ?", (day_id,)).fetchone()
    if day is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Training day not found.")

    sort_order = payload.sort_order
    if sort_order is None:
        row = conn.execute(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM exercises WHERE training_day_id = ?",
            (day_id,),
        ).fetchone()
        sort_order = int(row["next_order"])

    cursor = conn.execute(
        """
        INSERT INTO exercises (
            training_day_id, name, target_sets, target_reps,
            default_weight, rest_seconds, notes, sort_order
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            day_id,
            payload.name,
            payload.target_sets,
            payload.target_reps,
            payload.default_weight,
            payload.rest_seconds,
            payload.notes,
            sort_order,
        ),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM exercises WHERE id = ?", (int(cursor.lastrowid),)).fetchone()
    return _row_to_exercise(row)


@router.put("/days/{day_id}/exercises/reorder", response_model=list[ExerciseResponse])
def reorder_exercises(
    day_id: int,
    payload: ReorderRequest,
    conn: sqlite3.Connection = Depends(get_db),
) -> list[ExerciseResponse]:
    """Update sort_order for exercises belonging to a training day in a single transaction."""
    day = conn.execute("SELECT id FROM training_days WHERE id = ?", (day_id,)).fetchone()
    if day is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Training day not found.")

    ordered_ids = payload.ordered_ids
    if len(set(ordered_ids)) != len(ordered_ids):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Duplicate IDs in ordered_ids.")

    placeholders = ",".join("?" for _ in ordered_ids)
    existing = conn.execute(
        f"SELECT id FROM exercises WHERE training_day_id = ? AND id IN ({placeholders})",
        [day_id, *ordered_ids],
    ).fetchall()
    if len(existing) != len(ordered_ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="One or more exercise IDs do not belong to this training day.",
        )

    with conn:
        for index, ex_id in enumerate(ordered_ids):
            conn.execute(
                "UPDATE exercises SET sort_order = ? WHERE id = ? AND training_day_id = ?",
                (index, ex_id, day_id),
            )

    rows = conn.execute(
        """
        SELECT * FROM exercises
        WHERE training_day_id = ?
        ORDER BY is_archived ASC, sort_order ASC, id ASC
        """,
        (day_id,),
    ).fetchall()
    return [_row_to_exercise(r) for r in rows]


@router.patch("/exercises/{exercise_id}", response_model=ExerciseResponse)
def update_exercise(
    exercise_id: int,
    payload: ExerciseUpdate,
    conn: sqlite3.Connection = Depends(get_db),
) -> ExerciseResponse:
    """Partially update an exercise (including soft-archiving via is_archived)."""
    existing = conn.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,)).fetchone()
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exercise not found.")

    fields = payload.model_fields_set
    updates: list[str] = []
    params: list[object] = []

    if "training_day_id" in fields and payload.training_day_id is not None:
        target_day = conn.execute("SELECT id FROM training_days WHERE id = ?", (payload.training_day_id,)).fetchone()
        if target_day is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target training day not found.")
        updates.append("training_day_id = ?")
        params.append(payload.training_day_id)

    if "name" in fields and payload.name is not None:
        updates.append("name = ?")
        params.append(payload.name)
    if "target_sets" in fields and payload.target_sets is not None:
        updates.append("target_sets = ?")
        params.append(payload.target_sets)
    if "target_reps" in fields and payload.target_reps is not None:
        updates.append("target_reps = ?")
        params.append(payload.target_reps)
    if "default_weight" in fields:
        updates.append("default_weight = ?")
        params.append(payload.default_weight)
    if "rest_seconds" in fields and payload.rest_seconds is not None:
        updates.append("rest_seconds = ?")
        params.append(payload.rest_seconds)
    if "notes" in fields:
        updates.append("notes = ?")
        params.append(payload.notes)
    if "sort_order" in fields and payload.sort_order is not None:
        updates.append("sort_order = ?")
        params.append(payload.sort_order)
    if "is_archived" in fields and payload.is_archived is not None:
        updates.append("is_archived = ?")
        params.append(1 if payload.is_archived else 0)

    if updates:
        params.append(exercise_id)
        conn.execute(f"UPDATE exercises SET {', '.join(updates)} WHERE id = ?", params)
        conn.commit()

    updated = conn.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,)).fetchone()
    return _row_to_exercise(updated)
