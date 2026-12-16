export interface HealthResponse {
  status: string;
  db: string;
}

export interface Exercise {
  id: number;
  training_day_id: number;
  name: string;
  target_sets: number;
  target_reps: string;
  default_weight: number | null;
  rest_seconds: number;
  notes: string | null;
  sort_order: number;
  is_archived: boolean;
}

export interface ExerciseWithHistory extends Exercise {
  last_weight: number | null;
  last_reps: number | null;
  last_completed_at: string | null;
}

export interface TrainingDay {
  id: number;
  name: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  exercises: Exercise[];
}

export interface TrainingDayWithHistory {
  id: number;
  name: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  exercises: ExerciseWithHistory[];
}

export interface LastCompletedSessionBrief {
  id: number;
  training_day_id: number;
  day_name_snapshot: string;
  started_at: string;
  ended_at: string | null;
}

export interface NextWorkoutResponse {
  recommended_day: TrainingDayWithHistory | null;
  days: TrainingDayWithHistory[];
  last_completed_session: LastCompletedSessionBrief | null;
}

export interface ExerciseLog {
  id: number;
  session_id: number;
  exercise_id: number | null;
  exercise_name_snapshot: string;
  set_number: number;
  reps_done: number | null;
  weight_used: number | null;
  is_completed: boolean;
  completed_at: string | null;
}

export interface ExerciseLogUpsertItem {
  exercise_id: number;
  set_number: number;
  reps_done: number | null;
  weight_used: number | null;
  is_completed: boolean;
  completed_at: string | null;
}

export interface ExerciseLogBatchResponse {
  session_id: number;
  logs: ExerciseLog[];
}

export interface WorkoutExerciseMeta {
  exercise_id: number | null;
  name: string;
  target_sets: number;
  target_reps: string;
  default_weight: number | null;
  rest_seconds: number;
  notes: string | null;
  sort_order: number;
  last_weight: number | null;
  last_reps: number | null;
}

export interface WorkoutSession {
  id: number;
  training_day_id: number;
  day_name_snapshot: string;
  started_at: string;
  ended_at: string | null;
  status: 'in_progress' | 'completed' | 'abandoned';
  notes: string | null;
  logs: ExerciseLog[];
  exercises: WorkoutExerciseMeta[];
}

export interface WorkoutSummary {
  id: number;
  training_day_id: number;
  day_name_snapshot: string;
  started_at: string;
  ended_at: string;
  status: 'completed' | 'abandoned';
  notes: string | null;
  duration_minutes: number;
  completed_sets: number;
  total_sets: number;
  completion_rate: number;
  total_volume: number;
  total_reps: number;
}

export interface AvgDurationByDay {
  day_name: string;
  avg_minutes: number;
  count: number;
}

export interface RecentSessionItem {
  id: number;
  training_day_id: number;
  day_name: string;
  date: string;
  started_at: string;
  ended_at: string | null;
  duration_minutes: number;
  completed_sets: number;
  total_sets: number;
  completion_rate: number;
  total_volume: number;
}

export interface WorkoutDateEntry {
  date: string;
  count: number;
  day_names: string[];
}

export interface TrackableExerciseItem {
  id: number;
  name: string;
  day_name: string;
  is_archived: boolean;
  sessions_count: number;
}

export interface StatsSummary {
  total_sessions: number;
  sessions_this_week: number;
  current_streak_weeks: number;
  avg_duration_by_day: AvgDurationByDay[];
  recent_sessions: RecentSessionItem[];
  workout_dates: WorkoutDateEntry[];
  exercises: TrackableExerciseItem[];
}

export interface ExerciseSetDetail {
  set_number: number;
  reps_done: number | null;
  weight_used: number | null;
}

export interface ExerciseProgressPoint {
  session_id: number;
  date: string;
  started_at: string;
  max_weight: number;
  total_volume: number;
  total_reps: number;
  sets_completed: number;
  sets: ExerciseSetDetail[];
}

export interface ExerciseCreatePayload {
  name: string;
  target_sets: number;
  target_reps: string;
  default_weight?: number | null;
  rest_seconds?: number;
  notes?: string | null;
  sort_order?: number;
}

export interface ExerciseUpdatePayload {
  name?: string;
  target_sets?: number;
  target_reps?: string;
  default_weight?: number | null;
  rest_seconds?: number;
  notes?: string | null;
  sort_order?: number;
  is_archived?: boolean;
  training_day_id?: number;
}

export type RoutineImportMode = 'append' | 'replace_active';

export interface ImportExerciseItem {
  name: string;
  target_sets: number;
  target_reps: string;
  default_weight?: number | null;
  rest_seconds?: number;
  notes?: string | null;
}

export interface ImportTrainingDayItem {
  name: string;
  exercises: ImportExerciseItem[];
}

export interface RoutineImportPayload {
  mode: RoutineImportMode;
  days: ImportTrainingDayItem[];
}

export interface RoutineImportResponse {
  mode: RoutineImportMode;
  archived_days_count: number;
  imported_days_count: number;
  imported_exercises_count: number;
  days: TrainingDay[];
}
