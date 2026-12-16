import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  Dumbbell,
  Edit3,
  Eye,
  EyeOff,
  GripVertical,
  Plus,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import type {
  Exercise,
  ExerciseCreatePayload,
  ExerciseUpdatePayload,
  TrainingDay,
} from '../../api/types';
import { ExerciseForm } from './ExerciseForm';

interface DayManagerProps {
  reloadKey: number;
  onMutated: () => void;
}

export function DayManager({ reloadKey, onMutated }: DayManagerProps) {
  const [days, setDays] = useState<TrainingDay[]>([]);
  const [includeArchived, setIncludeArchived] = useState<boolean>(false);
  const [selectedDayId, setSelectedDayId] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Add / rename training day
  const [newDayName, setNewDayName] = useState<string>('');
  const [addingDay, setAddingDay] = useState<boolean>(false);
  const [editingDayId, setEditingDayId] = useState<number | null>(null);
  const [editingDayName, setEditingDayName] = useState<string>('');

  // Exercise modal state
  const [exerciseModal, setExerciseModal] = useState<
    { mode: 'create' } | { mode: 'edit'; exercise: Exercise } | null
  >(null);

  // Drag-and-drop IDs
  const [dragDayId, setDragDayId] = useState<number | null>(null);
  const [dragExId, setDragExId] = useState<number | null>(null);

  const loadDays = useCallback(async () => {
    setError(null);
    try {
      const list = await api.listDays(includeArchived);
      setDays(list);
      setSelectedDayId((prev) => {
        if (prev !== null && list.some((d) => d.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load training days.');
    } finally {
      setLoading(false);
    }
  }, [includeArchived]);

  useEffect(() => {
    loadDays();
  }, [loadDays, reloadKey]);

  const selectedDay = days.find((d) => d.id === selectedDayId) ?? days[0] ?? null;

  const handleAddDay = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newDayName.trim();
    if (!trimmed) return;
    setAddingDay(true);
    setError(null);
    try {
      const created = await api.createDay({ name: trimmed });
      setNewDayName('');
      await loadDays();
      setSelectedDayId(created.id);
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create training day.');
    } finally {
      setAddingDay(false);
    }
  };

  const handleRenameDay = async (dayId: number) => {
    const trimmed = editingDayName.trim();
    if (!trimmed) return;
    try {
      await api.updateDay(dayId, { name: trimmed });
      setEditingDayId(null);
      await loadDays();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename training day.');
    }
  };

  const handleToggleDayActive = async (day: TrainingDay) => {
    try {
      await api.updateDay(day.id, { is_active: !day.is_active });
      await loadDays();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update training day.');
    }
  };

  const commitDayOrder = async (reordered: TrainingDay[]) => {
    setDays(reordered);
    try {
      await api.reorderDays(reordered.map((d) => d.id));
      await loadDays();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reorder training days.');
      await loadDays();
    }
  };

  const moveDay = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= days.length) return;
    const copy = [...days];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    commitDayOrder(copy);
  };

  const handleDayDrop = (targetDayId: number) => {
    if (dragDayId === null || dragDayId === targetDayId) return;
    const fromIdx = days.findIndex((d) => d.id === dragDayId);
    const toIdx = days.findIndex((d) => d.id === targetDayId);
    if (fromIdx === -1 || toIdx === -1) return;
    const copy = [...days];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    setDragDayId(null);
    commitDayOrder(copy);
  };

  // Exercises CRUD & Reorder
  const handleSaveExercise = async (payload: ExerciseCreatePayload | ExerciseUpdatePayload) => {
    if (!selectedDay) return;
    if (exerciseModal?.mode === 'edit') {
      await api.updateExercise(exerciseModal.exercise.id, payload as ExerciseUpdatePayload);
    } else {
      await api.createExercise(selectedDay.id, payload as ExerciseCreatePayload);
    }
    setExerciseModal(null);
    await loadDays();
    onMutated();
  };

  const handleToggleExerciseArchive = async (exercise: Exercise) => {
    try {
      await api.updateExercise(exercise.id, { is_archived: !exercise.is_archived });
      await loadDays();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update exercise.');
    }
  };

  const commitExerciseOrder = async (dayId: number, reordered: Exercise[]) => {
    setDays((prev) =>
      prev.map((d) => (d.id === dayId ? { ...d, exercises: reordered } : d)),
    );
    try {
      await api.reorderExercises(
        dayId,
        reordered.map((e) => e.id),
      );
      await loadDays();
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reorder exercises.');
      await loadDays();
    }
  };

  const moveExercise = (index: number, delta: -1 | 1) => {
    if (!selectedDay) return;
    const list = selectedDay.exercises;
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const copy = [...list];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    commitExerciseOrder(selectedDay.id, copy);
  };

  const handleExerciseDrop = (targetExId: number) => {
    if (!selectedDay || dragExId === null || dragExId === targetExId) return;
    const list = selectedDay.exercises;
    const fromIdx = list.findIndex((e) => e.id === dragExId);
    const toIdx = list.findIndex((e) => e.id === targetExId);
    if (fromIdx === -1 || toIdx === -1) return;
    const copy = [...list];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    setDragExId(null);
    commitExerciseOrder(selectedDay.id, copy);
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN: Training Days */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-obsidian-700 dark:bg-obsidian-850 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Training Days
            </h3>
            <button
              type="button"
              onClick={() => setIncludeArchived((v) => !v)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors ${
                includeArchived
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-slate-400'
              }`}
            >
              {includeArchived ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              <span>{includeArchived ? 'Showing Archived' : 'Show Archived'}</span>
            </button>
          </div>

          {/* Create Training Day Form */}
          <form onSubmit={handleAddDay} className="mb-4 flex gap-2">
            <input
              type="text"
              value={newDayName}
              onChange={(e) => setNewDayName(e.target.value)}
              placeholder="e.g., Day 1 - Chest"
              aria-label="New training day name"
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={addingDay || !newDayName.trim()}
              className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Add Day
            </button>
          </form>

          {loading ? (
            <div className="space-y-2">
              <div className="h-14 animate-pulse rounded-xl bg-slate-100 dark:bg-obsidian-900" />
              <div className="h-14 animate-pulse rounded-xl bg-slate-100 dark:bg-obsidian-900" />
            </div>
          ) : days.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-obsidian-700 dark:text-slate-400">
              No training days yet. Add your first split day above (e.g., <em>Day 1 - Chest</em>).
            </div>
          ) : (
            <div className="space-y-2">
              {days.map((day, idx) => {
                const isSelected = selectedDay?.id === day.id;
                const isEditing = editingDayId === day.id;

                return (
                  <div
                    key={day.id}
                    draggable={!isEditing}
                    onDragStart={() => setDragDayId(day.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDayDrop(day.id)}
                    onDragEnd={() => setDragDayId(null)}
                    className={`group rounded-xl border p-2.5 transition-all ${
                      isSelected
                        ? 'border-amber-500/60 bg-amber-500/10 dark:border-amber-500/50 dark:bg-amber-500/[0.08]'
                        : 'border-slate-200 bg-slate-50/70 hover:border-slate-300 dark:border-obsidian-700 dark:bg-obsidian-900/70 dark:hover:border-slate-600'
                    } ${!day.is_active ? 'opacity-65' : ''}`}
                  >
                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editingDayName}
                          autoFocus
                          onChange={(e) => setEditingDayName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleRenameDay(day.id);
                            if (e.key === 'Escape') setEditingDayId(null);
                          }}
                          className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-amber-500 bg-white px-2.5 text-sm font-semibold text-slate-900 focus:outline-none dark:bg-obsidian-950 dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => handleRenameDay(day.id)}
                          aria-label="Save day name"
                          className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500 text-slate-950"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingDayId(null)}
                          aria-label="Cancel rename"
                          className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-200 text-slate-600 dark:bg-obsidian-800 dark:text-slate-300"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <div
                          className="cursor-grab text-slate-400 active:cursor-grabbing"
                          title="Drag to reorder"
                        >
                          <GripVertical className="h-4 w-4" />
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedDayId(day.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-bold text-slate-900 dark:text-white">
                              {day.name}
                            </span>
                            {!day.is_active && (
                              <span className="shrink-0 rounded-md bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-obsidian-700 dark:text-slate-300">
                                Archived
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
                            {day.exercises.filter((e) => !e.is_archived).length} active exercises
                          </p>
                        </button>

                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveDay(idx, -1)}
                            aria-label={`Move ${day.name} up`}
                            className="flex h-9 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-obsidian-800"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === days.length - 1}
                            onClick={() => moveDay(idx, 1)}
                            aria-label={`Move ${day.name} down`}
                            className="flex h-9 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-obsidian-800"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDayId(day.id);
                              setEditingDayName(day.name);
                            }}
                            aria-label={`Rename ${day.name}`}
                            className="flex h-9 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-amber-600 dark:text-slate-400 dark:hover:bg-obsidian-800 dark:hover:text-amber-400"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleDayActive(day)}
                            aria-label={day.is_active ? `Archive ${day.name}` : `Restore ${day.name}`}
                            title={
                              day.is_active
                                ? 'Archive day (preserves workout history)'
                                : 'Restore training day'
                            }
                            className="flex h-9 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-obsidian-800 dark:hover:text-rose-400"
                          >
                            {day.is_active ? (
                              <Archive className="h-3.5 w-3.5" />
                            ) : (
                              <ArchiveRestore className="h-3.5 w-3.5 text-emerald-500" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Exercises for Selected Training Day */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-obsidian-700 dark:bg-obsidian-850 lg:col-span-7">
          {!selectedDay ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center text-sm text-slate-500 dark:text-slate-400">
              <Dumbbell className="mb-2 h-8 w-8 text-slate-400" />
              <p>Select or create a training day to manage its exercises.</p>
            </div>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    Exercises in Split
                  </p>
                  <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                    {selectedDay.name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setExerciseModal({ mode: 'create' })}
                  className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-bold text-slate-950 shadow-sm hover:bg-amber-400 active:scale-95"
                >
                  <Plus className="h-4 w-4" />
                  Add Exercise
                </button>
              </div>

              {selectedDay.exercises.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500 dark:border-obsidian-700 dark:text-slate-400">
                  No exercises in <strong>{selectedDay.name}</strong> yet. Click{' '}
                  <strong>Add Exercise</strong> to build this routine.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {selectedDay.exercises.map((ex, idx) => (
                    <div
                      key={ex.id}
                      draggable
                      onDragStart={() => setDragExId(ex.id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleExerciseDrop(ex.id)}
                      onDragEnd={() => setDragExId(null)}
                      className={`flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 transition-all hover:border-slate-300 dark:border-obsidian-700 dark:bg-obsidian-900/70 dark:hover:border-slate-600 ${
                        ex.is_archived ? 'opacity-60' : ''
                      }`}
                    >
                      <div
                        className="mt-1 cursor-grab text-slate-400 active:cursor-grabbing"
                        title="Drag to reorder"
                      >
                        <GripVertical className="h-4 w-4" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-bold text-slate-900 dark:text-white">{ex.name}</h4>
                          <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-700 tabular-nums dark:text-amber-300">
                            {ex.target_sets} × {ex.target_reps}
                          </span>
                          {ex.is_archived && (
                            <span className="rounded-md bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-obsidian-700 dark:text-slate-300">
                              Archived
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                          <span>
                            Default:{' '}
                            {ex.default_weight !== null ? `${ex.default_weight} kg` : 'Bodyweight'}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {ex.rest_seconds}s rest
                          </span>
                        </div>

                        {ex.notes && (
                          <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                            {ex.notes}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveExercise(idx, -1)}
                          aria-label={`Move ${ex.name} up`}
                          className="flex h-9 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-obsidian-800"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === selectedDay.exercises.length - 1}
                          onClick={() => moveExercise(idx, 1)}
                          aria-label={`Move ${ex.name} down`}
                          className="flex h-9 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-obsidian-800"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setExerciseModal({ mode: 'edit', exercise: ex })}
                          aria-label={`Edit ${ex.name}`}
                          className="flex h-9 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-amber-600 dark:text-slate-400 dark:hover:bg-obsidian-800 dark:hover:text-amber-400"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleExerciseArchive(ex)}
                          aria-label={ex.is_archived ? `Restore ${ex.name}` : `Archive ${ex.name}`}
                          title={
                            ex.is_archived
                              ? 'Restore exercise'
                              : 'Archive exercise (preserves historical logs)'
                          }
                          className="flex h-9 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-obsidian-800 dark:hover:text-rose-400"
                        >
                          {ex.is_archived ? (
                            <ArchiveRestore className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Archive className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* Add/Edit Exercise Modal */}
      {exerciseModal && selectedDay && (
        <ExerciseForm
          initial={exerciseModal.mode === 'edit' ? exerciseModal.exercise : null}
          dayName={selectedDay.name}
          onSubmit={handleSaveExercise}
          onCancel={() => setExerciseModal(null)}
        />
      )}
    </div>
  );
}
