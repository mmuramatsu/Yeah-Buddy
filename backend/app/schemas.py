"""Pydantic v2 request and response schemas for Yeah!Buddy API."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator


class HealthResponse(BaseModel):
    status: str
    db: str


# ---------------------------------------------------------------------------
# Exercises
# ---------------------------------------------------------------------------


class ExerciseBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    target_sets: int = Field(default=3, ge=1, le=50)
    target_reps: str = Field(default="8-12", min_length=1, max_length=50)
    default_weight: float | None = Field(default=None, ge=0, le=10000)
    rest_seconds: int = Field(default=90, ge=0, le=3600)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("name", "target_reps")
    @classmethod
    def strip_required_text(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Field cannot be empty or whitespace")
        return stripped

    @field_validator("notes")
    @classmethod
    def normalize_notes(cls, v: str | None) -> str | None:
        if v is None:
            return None
        stripped = v.strip()
        return stripped if stripped else None


class ExerciseCreate(ExerciseBase):
    sort_order: int | None = None


class ExerciseUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    target_sets: int | None = Field(default=None, ge=1, le=50)
    target_reps: str | None = Field(default=None, min_length=1, max_length=50)
    default_weight: float | None = Field(default=None, ge=0, le=10000)
    rest_seconds: int | None = Field(default=None, ge=0, le=3600)
    notes: str | None = Field(default=None, max_length=2000)
    sort_order: int | None = None
    is_archived: bool | None = None
    training_day_id: int | None = None

    @field_validator("name", "target_reps")
    @classmethod
    def strip_optional_text(cls, v: str | None) -> str | None:
        if v is None:
            return None
        stripped = v.strip()
        if not stripped:
            raise ValueError("Field cannot be empty or whitespace")
        return stripped

    @field_validator("notes")
    @classmethod
    def normalize_notes(cls, v: str | None) -> str | None:
        if v is None:
            return None
        stripped = v.strip()
        return stripped if stripped else None


class ExerciseResponse(BaseModel):
    id: int
    training_day_id: int
    name: str
    target_sets: int
    target_reps: str
    default_weight: float | None
    rest_seconds: int
    notes: str | None
    sort_order: int
    is_archived: bool


class ExerciseWithHistoryResponse(ExerciseResponse):
    last_weight: float | None = None
    last_reps: int | None = None
    last_completed_at: str | None = None


# ---------------------------------------------------------------------------
# Training Days
# ---------------------------------------------------------------------------


class TrainingDayCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    sort_order: int | None = None

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Name cannot be empty or whitespace")
        return stripped


class TrainingDayUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    sort_order: int | None = None
    is_active: bool | None = None

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        stripped = v.strip()
        if not stripped:
            raise ValueError("Name cannot be empty or whitespace")
        return stripped


class ReorderRequest(BaseModel):
    ordered_ids: list[int] = Field(..., min_length=1)


class TrainingDayResponse(BaseModel):
    id: int
    name: str
    sort_order: int
    is_active: bool
    created_at: str
    exercises: list[ExerciseResponse] = Field(default_factory=list)


class TrainingDayWithHistoryResponse(BaseModel):
    id: int
    name: str
    sort_order: int
    is_active: bool
    created_at: str
    exercises: list[ExerciseWithHistoryResponse] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Workouts & Active Session
# ---------------------------------------------------------------------------


class LastCompletedSessionBrief(BaseModel):
    id: int
    training_day_id: int
    day_name_snapshot: str
    started_at: str
    ended_at: str | None


class NextWorkoutResponse(BaseModel):
    recommended_day: TrainingDayWithHistoryResponse | None
    days: list[TrainingDayWithHistoryResponse] = Field(default_factory=list)
    last_completed_session: LastCompletedSessionBrief | None = None


class StartWorkoutRequest(BaseModel):
    training_day_id: int


class ExerciseLogUpsertItem(BaseModel):
    exercise_id: int
    set_number: int = Field(..., ge=1, le=100)
    reps_done: int | None = Field(default=None, ge=0, le=10000)
    weight_used: float | None = Field(default=None, ge=0, le=10000)
    is_completed: bool = False
    completed_at: str | None = None


class ExerciseLogBatchUpsertRequest(BaseModel):
    logs: list[ExerciseLogUpsertItem]


class ExerciseLogResponse(BaseModel):
    id: int
    session_id: int
    exercise_id: int | None
    exercise_name_snapshot: str
    set_number: int
    reps_done: int | None
    weight_used: float | None
    is_completed: bool
    completed_at: str | None


class ExerciseLogBatchResponse(BaseModel):
    session_id: int
    logs: list[ExerciseLogResponse] = Field(default_factory=list)


class WorkoutExerciseMeta(BaseModel):
    exercise_id: int | None
    name: str
    target_sets: int
    target_reps: str
    default_weight: float | None
    rest_seconds: int
    notes: str | None
    sort_order: int
    last_weight: float | None = None
    last_reps: int | None = None


class WorkoutSessionResponse(BaseModel):
    id: int
    training_day_id: int
    day_name_snapshot: str
    started_at: str
    ended_at: str | None
    status: Literal["in_progress", "completed", "abandoned"]
    notes: str | None
    logs: list[ExerciseLogResponse] = Field(default_factory=list)
    exercises: list[WorkoutExerciseMeta] = Field(default_factory=list)


class FinishWorkoutRequest(BaseModel):
    status: Literal["completed", "abandoned"]
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("notes")
    @classmethod
    def normalize_notes(cls, v: str | None) -> str | None:
        if v is None:
            return None
        stripped = v.strip()
        return stripped if stripped else None


class WorkoutSummaryResponse(BaseModel):
    id: int
    training_day_id: int
    day_name_snapshot: str
    started_at: str
    ended_at: str
    status: Literal["completed", "abandoned"]
    notes: str | None
    duration_minutes: float
    completed_sets: int
    total_sets: int
    completion_rate: float
    total_volume: float
    total_reps: int


# ---------------------------------------------------------------------------
# Statistics & History
# ---------------------------------------------------------------------------


class AvgDurationByDay(BaseModel):
    day_name: str
    avg_minutes: float
    count: int


class RecentSessionItem(BaseModel):
    id: int
    training_day_id: int
    day_name: str
    date: str
    started_at: str
    ended_at: str | None
    duration_minutes: float
    completed_sets: int
    total_sets: int
    completion_rate: float
    total_volume: float


class WorkoutDateEntry(BaseModel):
    date: str
    count: int
    day_names: list[str] = Field(default_factory=list)


class TrackableExerciseItem(BaseModel):
    id: int
    name: str
    day_name: str
    is_archived: bool
    sessions_count: int


class StatsSummaryResponse(BaseModel):
    total_sessions: int
    sessions_this_week: int
    current_streak_weeks: int
    avg_duration_by_day: list[AvgDurationByDay] = Field(default_factory=list)
    recent_sessions: list[RecentSessionItem] = Field(default_factory=list)
    workout_dates: list[WorkoutDateEntry] = Field(default_factory=list)
    exercises: list[TrackableExerciseItem] = Field(default_factory=list)


class ExerciseSetDetail(BaseModel):
    set_number: int
    reps_done: int | None
    weight_used: float | None


class ExerciseProgressPoint(BaseModel):
    session_id: int
    date: str
    started_at: str
    max_weight: float
    total_volume: float
    total_reps: int
    sets_completed: int
    sets: list[ExerciseSetDetail] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Admin: Routine JSON Import
# ---------------------------------------------------------------------------


class ImportExerciseItem(ExerciseBase):
    pass


class ImportTrainingDayItem(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    exercises: list[ImportExerciseItem] = Field(default_factory=list)

    @field_validator("name")
    @classmethod
    def strip_day_name(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Day name cannot be empty or whitespace")
        return stripped


class RoutineImportRequest(BaseModel):
    mode: Literal["append", "replace_active"] = "append"
    days: list[ImportTrainingDayItem] = Field(..., min_length=1, max_length=50)


class RoutineImportResponse(BaseModel):
    mode: Literal["append", "replace_active"]
    archived_days_count: int
    imported_days_count: int
    imported_exercises_count: int
    days: list[TrainingDayResponse] = Field(default_factory=list)
