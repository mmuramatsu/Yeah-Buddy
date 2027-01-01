import {
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  Minus,
  Plus,
  Trash2,
} from 'lucide-react';
import type { ExerciseLog, WorkoutExerciseMeta } from '../../api/types';
import type { RestTimerController } from '../../hooks/useRestTimer';

interface ExerciseCardProps {
  meta: WorkoutExerciseMeta;
  logs: ExerciseLog[];
  restTimer: RestTimerController;
  isExpanded: boolean;
  highlightedExerciseId?: number | null;
  highlightedSetKey?: string | null;
  onToggleExpand: (exerciseId: number) => void;
  onUpdateSet: (
    exerciseId: number,
    setNumber: number,
    patch: { weight_used?: number | null; reps_done?: number | null; is_completed?: boolean },
    options?: { immediate?: boolean },
  ) => void;
  onToggleAll: (exerciseId: number, completed: boolean) => void;
  onAddExtraSet: (exerciseId: number) => void;
  onRemoveExtraSet: (exerciseId: number, setNumber: number) => void;
  onCompletedAction?: (exerciseId: number, setNumber: number | null) => void;
}

function roundWeight(val: number): number {
  return Math.max(0, Math.round(val * 100) / 100);
}

function weightStep(current: number | null): number {
  if (current !== null && current > 0 && current < 10) return 1;
  return 2.5;
}

export function ExerciseCard({
  meta,
  logs,
  restTimer,
  isExpanded,
  highlightedExerciseId = null,
  highlightedSetKey = null,
  onToggleExpand,
  onUpdateSet,
  onToggleAll,
  onAddExtraSet,
  onRemoveExtraSet,
  onCompletedAction,
}: ExerciseCardProps) {
  const exerciseId = meta.exercise_id;
  const completedCount = logs.filter((l) => l.is_completed).length;
  const allCompleted = logs.length > 0 && completedCount === logs.length;
  const isCardHighlighted = exerciseId !== null && highlightedExerciseId === exerciseId;

  const handleToggleSet = (log: ExerciseLog) => {
    if (exerciseId === null) return;
    const nextCompleted = !log.is_completed;
    onUpdateSet(exerciseId, log.set_number, { is_completed: nextCompleted }, { immediate: true });

    if (nextCompleted) {
      try {
        navigator.vibrate?.(25);
      } catch {
        // ignore
      }
      if (restTimer.autoStart && meta.rest_seconds > 0) {
        restTimer.start(meta.rest_seconds, meta.name);
      }
      onCompletedAction?.(exerciseId, log.set_number);
    }
  };

  const handleWeightDelta = (log: ExerciseLog, direction: 1 | -1) => {
    if (exerciseId === null) return;
    const base = log.weight_used ?? meta.default_weight ?? 0;
    const step = weightStep(base);
    const next = roundWeight(base + direction * step);
    onUpdateSet(exerciseId, log.set_number, { weight_used: next });
  };

  const handleRepsDelta = (log: ExerciseLog, direction: 1 | -1) => {
    if (exerciseId === null) return;
    const base = log.reps_done ?? 0;
    const next = Math.max(0, base + direction);
    onUpdateSet(exerciseId, log.set_number, { reps_done: next });
  };

  // =========================================================================
  // COLLAPSED COMPACT ROW
  // =========================================================================
  if (!isExpanded) {
    return (
      <section
        data-exercise-card={exerciseId ?? undefined}
        className={`scroll-mt-[190px] overflow-hidden rounded-2xl border transition-all duration-200 md:scroll-mt-20 ${
          isCardHighlighted
            ? 'border-amber-400 ring-2 ring-amber-400/50 dark:border-amber-400 dark:bg-obsidian-850'
            : allCompleted
              ? 'border-emerald-500/35 bg-emerald-500/[0.05] dark:border-emerald-500/30 dark:bg-obsidian-850/90'
              : 'border-slate-200 bg-white hover:border-slate-300 dark:border-obsidian-700 dark:bg-obsidian-850 dark:hover:border-slate-600'
        }`}
      >
        <button
          type="button"
          onClick={() => exerciseId !== null && onToggleExpand(exerciseId)}
          aria-expanded={false}
          className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors active:bg-slate-100/80 dark:active:bg-obsidian-800/80"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {allCompleted ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
            ) : completedCount > 0 ? (
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400 ring-4 ring-amber-400/20" />
            ) : (
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-slate-300 dark:bg-slate-600" />
            )}
            <span
              className={`truncate text-sm font-bold sm:text-base ${
                allCompleted
                  ? 'text-slate-500 dark:text-slate-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {meta.name}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                allCompleted
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : completedCount > 0
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-slate-100 text-slate-600 dark:bg-obsidian-800 dark:text-slate-300'
              }`}
            >
              {completedCount}/{logs.length}
            </span>
            <ChevronDown className="h-4 w-4 text-slate-400" />
          </div>
        </button>
      </section>
    );
  }

  // =========================================================================
  // EXPANDED ACTIVE EXERCISE CARD
  // =========================================================================
  return (
    <section
      data-exercise-card={exerciseId ?? undefined}
      className={`scroll-mt-[190px] overflow-hidden rounded-2xl border transition-all duration-300 md:scroll-mt-20 ${
        isCardHighlighted
          ? 'border-amber-400 ring-2 ring-amber-400/50 dark:border-amber-400 dark:bg-obsidian-850'
          : allCompleted
            ? 'border-emerald-500/40 bg-emerald-500/[0.04] dark:border-emerald-500/35 dark:bg-obsidian-850'
            : 'border-amber-500/40 bg-white shadow-sm dark:border-amber-500/35 dark:bg-obsidian-850'
      }`}
    >
      {/* Card Header */}
      <div className="border-b border-slate-100 px-4 py-3.5 dark:border-obsidian-700/80">
        <div className="flex items-start justify-between gap-2.5">
          {/* Tappable title area to collapse */}
          <button
            type="button"
            onClick={() => exerciseId !== null && onToggleExpand(exerciseId)}
            aria-expanded={true}
            className="min-w-0 flex-1 text-left"
          >
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                {meta.name}
              </h3>
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                  allCompleted
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {completedCount}/{logs.length} sets
              </span>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            {exerciseId !== null && (
              <button
                type="button"
                onClick={() => {
                  const nextAll = !allCompleted;
                  onToggleAll(exerciseId, nextAll);
                  if (nextAll) {
                    if (restTimer.autoStart && meta.rest_seconds > 0) {
                      restTimer.start(meta.rest_seconds, meta.name);
                    }
                    onCompletedAction?.(exerciseId, null);
                  }
                }}
                className={`flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-all active:scale-95 ${
                  allCompleted
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-amber-500/50 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-slate-200'
                }`}
                aria-label={
                  allCompleted
                    ? `Uncheck all sets for ${meta.name}`
                    : `Mark all sets done for ${meta.name}`
                }
              >
                <CheckCheck className="h-4 w-4" />
                <span>{allCompleted ? 'Done' : 'All'}</span>
              </button>
            )}

            {exerciseId !== null && (
              <button
                type="button"
                onClick={() => onToggleExpand(exerciseId)}
                aria-label={`Collapse ${meta.name}`}
                aria-expanded={true}
                className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 hover:text-slate-800 active:scale-95 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-slate-400 dark:hover:text-white"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-medium text-slate-700 dark:text-slate-300">
            Target: {meta.target_sets} × {meta.target_reps}
          </span>
          {meta.last_weight !== null || meta.last_reps !== null ? (
            <span className="tabular-nums">
              Last: {meta.last_weight !== null ? `${meta.last_weight} kg` : 'BW'}
              {meta.last_reps !== null ? ` × ${meta.last_reps}` : ''}
            </span>
          ) : meta.default_weight !== null ? (
            <span className="tabular-nums">Default: {meta.default_weight} kg</span>
          ) : (
            <span>Bodyweight</span>
          )}
          {meta.rest_seconds > 0 && (
            <button
              type="button"
              onClick={() => restTimer.start(meta.rest_seconds, meta.name)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
              title="Start rest timer now"
            >
              <Clock className="h-3.5 w-3.5" />
              {meta.rest_seconds}s rest
            </button>
          )}
        </div>
      </div>

      {/* Optional Setup / Cue Notes */}
      {meta.notes && (
        <div className="flex items-start gap-2 border-b border-slate-100 bg-slate-50/80 px-4 py-2 text-xs text-slate-600 dark:border-obsidian-700/60 dark:bg-obsidian-900/60 dark:text-slate-300">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
          <p className="leading-relaxed">{meta.notes}</p>
        </div>
      )}

      {/* Sets List */}
      <div className="divide-y divide-slate-100 dark:divide-obsidian-700/60">
        {logs.map((log, idx) => {
          const rowKey = `${log.exercise_id}:${log.set_number}`;
          const isRowHighlighted = highlightedSetKey === rowKey;
          const isBonusSet = log.set_number > meta.target_sets;
          return (
            <div
              key={`${log.exercise_id}-${log.set_number}`}
              data-set-row={rowKey}
              className={`scroll-mt-[190px] px-3 py-3 transition-colors duration-300 sm:px-4 md:scroll-mt-24 ${
                isRowHighlighted
                  ? 'bg-amber-500/15 ring-1 ring-inset ring-amber-400/60 dark:bg-amber-500/15'
                  : log.is_completed
                    ? 'bg-emerald-500/[0.07] dark:bg-emerald-500/[0.08]'
                    : ''
              }`}
            >
              {isBonusSet && exerciseId !== null && (
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                    Bonus Set
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveExtraSet(exerciseId, log.set_number)}
                    aria-label={`Remove bonus set ${idx + 1} for ${meta.name}`}
                    className="inline-flex min-h-[44px] -my-1.5 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-500/10 active:scale-95 dark:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove</span>
                  </button>
                </div>
              )}

              <div className="flex items-center gap-1.5 sm:gap-3">
                {/* Set Badge */}
                <div
                  className={`flex h-9 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold tabular-nums sm:w-8 ${
                    log.is_completed
                      ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                      : isBonusSet
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-slate-100 text-slate-500 dark:bg-obsidian-800 dark:text-slate-400'
                  }`}
                >
                  {idx + 1}
                </div>

                {/* Weight & Reps Inputs (responsive compact steppers with >=44px tap targets) */}
                <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-1.5 sm:grid-cols-2 sm:gap-2">
                  {/* Weight Stepper */}
                  <div className="flex min-w-0 flex-col">
                    <span className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Weight (kg)
                    </span>
                    <div className="flex min-w-0 items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-obsidian-700 dark:bg-obsidian-900">
                      <button
                        type="button"
                        onClick={() => handleWeightDelta(log, -1)}
                        aria-label={`Decrease weight for set ${log.set_number}`}
                        className="flex min-h-[44px] w-8 shrink-0 items-center justify-center text-slate-500 hover:bg-slate-200/70 active:bg-slate-300/60 dark:text-slate-300 dark:hover:bg-obsidian-800 sm:w-10"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        min="0"
                        aria-label={`Weight in kg for ${meta.name} set ${log.set_number}`}
                        value={log.weight_used ?? ''}
                        placeholder="BW"
                        onChange={(e) => {
                          if (exerciseId === null) return;
                          const raw = e.target.value;
                          const parsed = raw === '' ? null : Math.max(0, Number(raw));
                          onUpdateSet(exerciseId, log.set_number, {
                            weight_used: Number.isNaN(parsed) ? null : parsed,
                          });
                        }}
                        className="min-h-[44px] min-w-0 w-0 flex-1 bg-transparent px-0.5 text-center text-[13px] font-bold text-slate-900 tabular-nums focus:outline-none dark:text-white sm:text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => handleWeightDelta(log, 1)}
                        aria-label={`Increase weight for set ${log.set_number}`}
                        className="flex min-h-[44px] w-8 shrink-0 items-center justify-center text-slate-500 hover:bg-slate-200/70 active:bg-slate-300/60 dark:text-slate-300 dark:hover:bg-obsidian-800 sm:w-10"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Reps Stepper */}
                  <div className="flex min-w-0 flex-col">
                    <span className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Reps
                    </span>
                    <div className="flex min-w-0 items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-obsidian-700 dark:bg-obsidian-900">
                      <button
                        type="button"
                        onClick={() => handleRepsDelta(log, -1)}
                        aria-label={`Decrease reps for set ${log.set_number}`}
                        className="flex min-h-[44px] w-8 shrink-0 items-center justify-center text-slate-500 hover:bg-slate-200/70 active:bg-slate-300/60 dark:text-slate-300 dark:hover:bg-obsidian-800 sm:w-10"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        step="1"
                        min="0"
                        aria-label={`Reps for ${meta.name} set ${log.set_number}`}
                        value={log.reps_done ?? ''}
                        placeholder="—"
                        onChange={(e) => {
                          if (exerciseId === null) return;
                          const raw = e.target.value;
                          const parsed = raw === '' ? null : Math.max(0, Math.floor(Number(raw)));
                          onUpdateSet(exerciseId, log.set_number, {
                            reps_done: Number.isNaN(parsed) ? null : parsed,
                          });
                        }}
                        className="min-h-[44px] min-w-0 w-0 flex-1 bg-transparent px-0.5 text-center text-[13px] font-bold text-slate-900 tabular-nums focus:outline-none dark:text-white sm:text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => handleRepsDelta(log, 1)}
                        aria-label={`Increase reps for set ${log.set_number}`}
                        className="flex min-h-[44px] w-8 shrink-0 items-center justify-center text-slate-500 hover:bg-slate-200/70 active:bg-slate-300/60 dark:text-slate-300 dark:hover:bg-obsidian-800 sm:w-10"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Set Done Button (>=44x44px mobile, >=48x48px sm+ for effortless one-handed gym taps) */}
                <div className="pt-4">
                  <button
                    type="button"
                    onClick={() => handleToggleSet(log)}
                    aria-pressed={log.is_completed}
                    aria-label={
                      log.is_completed
                        ? `Mark ${meta.name} set ${log.set_number} incomplete`
                        : `Mark ${meta.name} set ${log.set_number} done`
                    }
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 font-bold transition-all active:scale-90 sm:h-12 sm:w-12 ${
                      log.is_completed
                        ? 'border-emerald-500 bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/25'
                        : 'border-slate-300 bg-white text-slate-400 hover:border-amber-400 hover:text-amber-500 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-slate-500 dark:hover:border-amber-500/70'
                    }`}
                  >
                    <Check className="h-6 w-6 stroke-[2.75]" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Extra Set */}
      {exerciseId !== null && (
        <div className="border-t border-slate-100 px-4 py-2 dark:border-obsidian-700/60">
          <button
            type="button"
            onClick={() => onAddExtraSet(exerciseId)}
            className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-obsidian-800 dark:hover:text-slate-200"
          >
            <Plus className="h-4 w-4" />
            Add Bonus Set
          </button>
        </div>
      )}
    </section>
  );
}
