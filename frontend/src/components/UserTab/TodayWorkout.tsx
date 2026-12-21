import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock,
  Dumbbell,
  Play,
  RefreshCw,
  Settings2,
  Sparkles,
  Timer,
  Trash2,
} from 'lucide-react';
import { api } from '../../api/client';
import type { ExerciseLog, NextWorkoutResponse, TrainingDayWithHistory } from '../../api/types';
import type { ActiveWorkoutController } from '../../hooks/useActiveWorkout';
import type { RestTimerController } from '../../hooks/useRestTimer';
import { ExerciseCard } from './ExerciseCard';

interface TodayWorkoutProps {
  workout: ActiveWorkoutController;
  restTimer: RestTimerController;
  refreshSignal: number;
  onGoToAdmin: () => void;
}

function formatElapsed(startedAtIso: string, nowMs: number): string {
  const startMs = Date.parse(startedAtIso);
  if (Number.isNaN(startMs)) return '00:00';
  const totalSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function TodayWorkout({
  workout,
  restTimer,
  refreshSignal,
  onGoToAdmin,
}: TodayWorkoutProps) {
  const [nextData, setNextData] = useState<NextWorkoutResponse | null>(null);
  const [selectedDayId, setSelectedDayId] = useState<number | null>(null);
  const [loadingNext, setLoadingNext] = useState<boolean>(true);
  const [starting, setStarting] = useState<boolean>(false);
  const [finishing, setFinishing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sessionNotes, setSessionNotes] = useState<string>('');
  const [confirmAbandon, setConfirmAbandon] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [expandedExerciseId, setExpandedExerciseId] = useState<number | null>(null);
  const [highlightedExerciseId, setHighlightedExerciseId] = useState<number | null>(null);
  const [highlightedSetKey, setHighlightedSetKey] = useState<string | null>(null);

  const finishSectionRef = useRef<HTMLDivElement | null>(null);
  const scrollTimeoutRef = useRef<number | null>(null);
  const highlightTimeoutRef = useRef<number | null>(null);
  const initializedSessionIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrollTimeoutRef.current !== null) window.clearTimeout(scrollTimeoutRef.current);
      if (highlightTimeoutRef.current !== null) window.clearTimeout(highlightTimeoutRef.current);
    };
  }, []);

  // Automatically expand the topmost incomplete exercise whenever a session loads or starts
  useEffect(() => {
    const active = workout.session;
    if (!active) {
      initializedSessionIdRef.current = null;
      setExpandedExerciseId(null);
      return;
    }
    if (initializedSessionIdRef.current === active.id) return;
    initializedSessionIdRef.current = active.id;

    const firstIncomplete = active.exercises.find(
      (ex) =>
        ex.exercise_id !== null &&
        active.logs.some((l) => l.exercise_id === ex.exercise_id && !l.is_completed),
    );
    setExpandedExerciseId(firstIncomplete?.exercise_id ?? null);
  }, [workout.session]);

  const handleToggleExpand = useCallback(
    (exerciseId: number) => {
      const next = expandedExerciseId === exerciseId ? null : exerciseId;
      setExpandedExerciseId(next);
      if (next !== null) {
        if (scrollTimeoutRef.current !== null) window.clearTimeout(scrollTimeoutRef.current);
        scrollTimeoutRef.current = window.setTimeout(() => {
          const prefersReduced =
            typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          const el = document.querySelector<HTMLElement>(`[data-exercise-card="${next}"]`);
          el?.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
        }, 80);
      }
    },
    [expandedExerciseId],
  );

  const handleCompletedAction = useCallback(
    (completedExerciseId: number, completedSetNumber: number | null) => {
      const active = workout.session;
      if (!active) return;

      const isCompletedAfter = (log: ExerciseLog): boolean => {
        if (log.exercise_id === completedExerciseId) {
          if (completedSetNumber === null) return true;
          if (log.set_number === completedSetNumber) return true;
        }
        return log.is_completed;
      };

      type ScrollTarget =
        | { kind: 'set'; key: string }
        | { kind: 'exercise'; exerciseId: number }
        | { kind: 'finish' };

      let target: ScrollTarget | null = null;

      // 1. If a single set was marked done, move to the topmost uncompleted set in this exercise
      if (completedSetNumber !== null) {
        const sameExUncompleted = active.logs
          .filter((l) => l.exercise_id === completedExerciseId && !isCompletedAfter(l))
          .sort((a, b) => a.set_number - b.set_number);

        if (sameExUncompleted.length > 0) {
          const topmostSet = sameExUncompleted[0];
          target = { kind: 'set', key: `${completedExerciseId}:${topmostSet.set_number}` };
        }
      }

      // 2. Otherwise jump to the topmost exercise in the workout that still has uncompleted sets
      if (!target) {
        const topmostExercise = active.exercises.find(
          (candidate) =>
            candidate.exercise_id !== null &&
            active.logs.some(
              (l) => l.exercise_id === candidate.exercise_id && !isCompletedAfter(l),
            ),
        );
        if (topmostExercise?.exercise_id !== null && topmostExercise?.exercise_id !== undefined) {
          target = { kind: 'exercise', exerciseId: topmostExercise.exercise_id };
        }
      }

      // 3. Every set in the entire workout is done -> scroll to Finish Workout button
      if (!target) {
        target = { kind: 'finish' };
      }

      // Collapse completed exercise and expand the next topmost incomplete exercise
      if (target.kind === 'set') {
        setExpandedExerciseId(completedExerciseId);
      } else if (target.kind === 'exercise') {
        setExpandedExerciseId(target.exerciseId);
      } else {
        setExpandedExerciseId(null);
      }

      if (scrollTimeoutRef.current !== null) window.clearTimeout(scrollTimeoutRef.current);
      if (highlightTimeoutRef.current !== null) window.clearTimeout(highlightTimeoutRef.current);

      const resolvedTarget = target;
      scrollTimeoutRef.current = window.setTimeout(() => {
        const prefersReduced =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const behavior: ScrollBehavior = prefersReduced ? 'auto' : 'smooth';

        if (resolvedTarget.kind === 'set') {
          const el = document.querySelector<HTMLElement>(
            `[data-set-row="${resolvedTarget.key}"]`,
          );
          el?.scrollIntoView({ behavior, block: 'center' });
          setHighlightedExerciseId(null);
          setHighlightedSetKey(resolvedTarget.key);
        } else if (resolvedTarget.kind === 'exercise') {
          const el = document.querySelector<HTMLElement>(
            `[data-exercise-card="${resolvedTarget.exerciseId}"]`,
          );
          el?.scrollIntoView({ behavior, block: 'start' });
          setHighlightedSetKey(null);
          setHighlightedExerciseId(resolvedTarget.exerciseId);
        } else {
          finishSectionRef.current?.scrollIntoView({ behavior, block: 'center' });
          setHighlightedSetKey(null);
          setHighlightedExerciseId(null);
        }

        highlightTimeoutRef.current = window.setTimeout(() => {
          setHighlightedSetKey(null);
          setHighlightedExerciseId(null);
        }, 1100);
      }, 160);
    },
    [workout.session],
  );

  const loadNextWorkout = useCallback(async () => {
    setLoadingNext(true);
    setErrorMsg(null);
    try {
      const data = await api.getNextWorkout();
      setNextData(data);
      setSelectedDayId((prev) => {
        if (prev !== null && data.days.some((d) => d.id === prev)) {
          return prev;
        }
        return data.recommended_day?.id ?? data.days[0]?.id ?? null;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load your training schedule.');
    } finally {
      setLoadingNext(false);
    }
  }, []);

  useEffect(() => {
    if (!workout.session) {
      loadNextWorkout();
    }
  }, [workout.session, refreshSignal, loadNextWorkout]);

  // Live elapsed timer tick while a workout is active
  useEffect(() => {
    if (!workout.session) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [workout.session]);

  const selectedDay: TrainingDayWithHistory | null = useMemo(() => {
    if (!nextData || nextData.days.length === 0) return null;
    return (
      nextData.days.find((d) => d.id === selectedDayId) ??
      nextData.recommended_day ??
      nextData.days[0]
    );
  }, [nextData, selectedDayId]);

  const handleStart = async () => {
    if (!selectedDay) return;
    setStarting(true);
    setErrorMsg(null);
    try {
      await workout.startWorkout(selectedDay.id);
      setSessionNotes('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not start workout session.');
      // Refresh active session in case one was already active
      await workout.refreshFromServer();
    } finally {
      setStarting(false);
    }
  };

  const handleFinish = async (status: 'completed' | 'abandoned') => {
    setFinishing(true);
    setErrorMsg(null);
    try {
      restTimer.skip();
      const result = await workout.finishWorkout(status, sessionNotes.trim() || null);
      setConfirmAbandon(false);
      if (result.queuedOffline) {
        setErrorMsg(
          'Offline mode: your finished workout is safely stored on this device and will save automatically once connection returns.',
        );
      } else {
        setSessionNotes('');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to finish workout.');
    } finally {
      setFinishing(false);
    }
  };

  // =========================================================================
  // ACTIVE WORKOUT MODE
  // =========================================================================
  if (workout.session) {
    const active = workout.session;
    const totalSets = active.logs.length;
    const completedSets = active.logs.filter((l) => l.is_completed).length;
    const pct = totalSets > 0 ? Math.round((completedSets / totalSets) * 100) : 0;

    return (
      <div className="space-y-4 pb-44 md:pb-24">
        {/* Sticky Active Workout Progress Header */}
        <div className="sticky top-14 z-20 -mx-4 border-b border-slate-200/80 bg-slate-50/95 px-4 py-3 backdrop-blur-md dark:border-obsidian-700/80 dark:bg-obsidian-900/95 md:static md:mx-0 md:rounded-2xl md:border md:p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-400" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Live Session
                </span>
              </div>
              <h2 className="truncate text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
                {active.day_name_snapshot}
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={restTimer.toggleAutoStart}
                aria-pressed={restTimer.autoStart}
                className={`flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                  restTimer.autoStart
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 bg-white text-slate-500 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-slate-400'
                }`}
                title="Automatically start rest timer when checking off a set"
              >
                <Timer className="h-4 w-4" />
                <span className="hidden sm:inline">Auto-Rest</span>
                <span>{restTimer.autoStart ? 'ON' : 'OFF'}</span>
              </button>

              <div className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-900 tabular-nums dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white">
                <Clock className="h-4 w-4 text-amber-500" />
                {formatElapsed(active.started_at, nowMs)}
              </div>
            </div>
          </div>

          {/* Completion Progress Bar */}
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span className="tabular-nums">
                {completedSets} of {totalSets} sets completed
              </span>
              <span className="font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                {pct}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-obsidian-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Queued Offline Finish Banner */}
        {workout.pendingFinishStatus && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
              <span>
                Finish ({workout.pendingFinishStatus}) queued offline. Will save automatically when
                back online.
              </span>
            </div>
            <button
              type="button"
              onClick={() => workout.retrySyncNow()}
              className="flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-amber-500 px-3 font-bold text-slate-950"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">
            {errorMsg}
          </div>
        )}

        {/* Exercise Cards */}
        {active.exercises.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-obsidian-700 dark:text-slate-400">
            This training day has no exercises configured yet. Add exercises in the Admin tab.
          </div>
        ) : (
          <div className="space-y-3.5">
            {active.exercises.map((exMeta) => {
              const exLogs = active.logs
                .filter((l) => l.exercise_id === exMeta.exercise_id)
                .sort((a, b) => a.set_number - b.set_number);

              return (
                <ExerciseCard
                  key={exMeta.exercise_id ?? exMeta.name}
                  meta={exMeta}
                  logs={exLogs}
                  restTimer={restTimer}
                  isExpanded={
                    exMeta.exercise_id !== null && expandedExerciseId === exMeta.exercise_id
                  }
                  highlightedExerciseId={highlightedExerciseId}
                  highlightedSetKey={highlightedSetKey}
                  onToggleExpand={handleToggleExpand}
                  onUpdateSet={workout.updateSet}
                  onToggleAll={workout.toggleAllExerciseSets}
                  onAddExtraSet={workout.addExtraSet}
                  onRemoveExtraSet={workout.removeExtraSet}
                  onCompletedAction={handleCompletedAction}
                />
              );
            })}
          </div>
        )}

        {/* Session Notes */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-obsidian-700 dark:bg-obsidian-850">
          <label
            htmlFor="session-notes"
            className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
          >
            Session Notes (optional)
          </label>
          <textarea
            id="session-notes"
            rows={2}
            value={sessionNotes}
            onChange={(e) => setSessionNotes(e.target.value)}
            placeholder="How did the session feel? Any PRs, form cues, or adjustments..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white"
          />
        </div>

        {/* Finish / Abandon Actions */}
        <div ref={finishSectionRef} className="flex flex-col gap-2.5 pt-1 sm:flex-row">
          <button
            type="button"
            disabled={finishing}
            onClick={() => handleFinish('completed')}
            className="flex min-h-[54px] flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-6 text-base font-extrabold text-slate-950 shadow-lg shadow-emerald-500/20 transition-all active:scale-[0.98] hover:bg-emerald-400 disabled:opacity-60"
          >
            <CheckCircle2 className="h-5 w-5" />
            {finishing ? 'Saving Workout...' : 'Finish Workout'}
          </button>

          <button
            type="button"
            disabled={finishing}
            onClick={() => setConfirmAbandon(true)}
            className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-5 text-sm font-semibold text-rose-600 transition-all active:scale-[0.98] hover:bg-rose-500/20 dark:text-rose-300"
          >
            <Trash2 className="h-4 w-4" />
            Discard
          </button>
        </div>

        {/* Discard Confirmation Dialog */}
        {confirmAbandon && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-obsidian-700 dark:bg-obsidian-850">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-500">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Discard this workout?
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                This session will be marked as abandoned and will not count toward your workout
                rotation or statistics.
              </p>
              <div className="mt-5 flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setConfirmAbandon(false)}
                  className="flex min-h-[46px] flex-1 items-center justify-center rounded-xl border border-slate-200 bg-slate-100 text-sm font-semibold text-slate-800 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-slate-200"
                >
                  Keep Training
                </button>
                <button
                  type="button"
                  disabled={finishing}
                  onClick={() => handleFinish('abandoned')}
                  className="flex min-h-[46px] flex-1 items-center justify-center rounded-xl bg-rose-500 text-sm font-bold text-white hover:bg-rose-600"
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // PRE-WORKOUT SELECTION & PREVIEW MODE
  // =========================================================================
  if (loadingNext || workout.isHydrating) {
    return (
      <div className="space-y-4">
        <div className="h-44 animate-pulse rounded-3xl bg-slate-200 dark:bg-obsidian-800" />
        <div className="h-24 animate-pulse rounded-2xl bg-slate-200 dark:bg-obsidian-800" />
        <div className="h-24 animate-pulse rounded-2xl bg-slate-200 dark:bg-obsidian-800" />
      </div>
    );
  }

  if (errorMsg && !nextData) {
    return (
      <div className="rounded-3xl border border-rose-500/30 bg-rose-500/10 p-6 text-center">
        <p className="text-sm font-medium text-rose-700 dark:text-rose-200">{errorMsg}</p>
        <button
          type="button"
          onClick={loadNextWorkout}
          className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950"
        >
          <RefreshCw className="h-4 w-4" />
          Retry
        </button>
      </div>
    );
  }

  if (!nextData || nextData.days.length === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-obsidian-700 dark:bg-obsidian-850">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
          <Dumbbell className="h-8 w-8" />
        </div>
        <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
          Welcome to Yeah!Buddy
        </h2>
        <p className="mx-auto mt-2 max-w-sm text-sm text-slate-500 dark:text-slate-400">
          You haven’t configured any training days yet. Head over to the Admin tab to build your
          workout split and exercises.
        </p>
        <button
          type="button"
          onClick={onGoToAdmin}
          className="mt-6 inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-amber-500 px-6 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/20 active:scale-95 hover:bg-amber-400"
        >
          <Settings2 className="h-4 w-4" />
          Set Up Workout Split
        </button>
      </div>
    );
  }

  const isRecommended = selectedDay?.id === nextData.recommended_day?.id;

  return (
    <div className="space-y-5 pb-16">
      {/* Hero Card for Today's Routine */}
      <div className="relative overflow-hidden rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-obsidian-700 dark:bg-gradient-to-br dark:from-obsidian-850 dark:to-obsidian-900 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isRecommended ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-700 dark:text-amber-300">
                <Sparkles className="h-3.5 w-3.5" />
                Recommended Next
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-3 py-1 text-xs font-semibold text-slate-700 dark:bg-obsidian-800 dark:text-slate-300">
                Manual Selection
              </span>
            )}
          </div>

          {nextData.last_completed_session && (
            <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
              <CalendarClock className="h-3.5 w-3.5" />
              Last: {nextData.last_completed_session.day_name_snapshot}
            </span>
          )}
        </div>

        {/* Quick Training Day Dropdown Selector (FR-03) */}
        <div className="mt-4">
          <label
            htmlFor="training-day-select"
            className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
          >
            Today’s Training Day
          </label>
          <div className="relative">
            <select
              id="training-day-select"
              value={selectedDay?.id ?? ''}
              onChange={(e) => setSelectedDayId(Number(e.target.value))}
              className="min-h-[50px] w-full appearance-none rounded-2xl border border-slate-200 bg-slate-50 pl-4 pr-11 text-lg font-extrabold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white"
            >
              {nextData.days.map((day) => (
                <option key={day.id} value={day.id}>
                  {day.name}
                  {day.id === nextData.recommended_day?.id ? ' ★ (Next)' : ''}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
          </div>
        </div>

        {/* Quick Day Pills when split has <= 6 days */}
        {nextData.days.length > 1 && nextData.days.length <= 6 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {nextData.days.map((day) => {
              const active = day.id === selectedDay?.id;
              return (
                <button
                  key={day.id}
                  type="button"
                  onClick={() => setSelectedDayId(day.id)}
                  className={`min-h-[38px] rounded-xl px-3 text-xs font-semibold transition-all ${
                    active
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-obsidian-800 dark:text-slate-300 dark:hover:bg-obsidian-700'
                  }`}
                >
                  {day.name}
                </button>
              );
            })}
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-200">
            {errorMsg}
          </div>
        )}

        {/* Prominent Start Workout CTA (FR-04) */}
        <button
          type="button"
          disabled={starting || !selectedDay || selectedDay.exercises.length === 0}
          onClick={handleStart}
          className="mt-5 flex min-h-[56px] w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 px-6 text-base font-extrabold text-slate-950 shadow-lg shadow-amber-500/25 transition-all active:scale-[0.98] hover:from-amber-400 hover:to-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Play className="h-5 w-5 fill-current" />
          {starting ? 'Starting Session...' : 'Start Workout'}
        </button>

        {selectedDay && selectedDay.exercises.length === 0 && (
          <p className="mt-2.5 text-center text-xs text-amber-600 dark:text-amber-400">
            Add at least one exercise to this day in the Admin tab before starting.
          </p>
        )}
      </div>

      {/* Exercise Preview List */}
      {selectedDay && selectedDay.exercises.length > 0 && (
        <div>
          <div className="mb-2.5 flex items-center justify-between px-1">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Planned Exercises ({selectedDay.exercises.length})
            </h3>
            <span className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {selectedDay.exercises.reduce((acc, e) => acc + e.target_sets, 0)} total sets
            </span>
          </div>

          <div className="space-y-2.5">
            {selectedDay.exercises.map((ex, idx) => (
              <div
                key={ex.id}
                className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 dark:border-obsidian-700 dark:bg-obsidian-850"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-xs font-bold text-slate-500 tabular-nums dark:bg-obsidian-800 dark:text-slate-400">
                  {idx + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="font-bold text-slate-900 dark:text-white">{ex.name}</h4>
                    <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700 tabular-nums dark:bg-obsidian-800 dark:text-amber-300">
                      {ex.target_sets} × {ex.target_reps}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {ex.last_weight !== null || ex.last_reps !== null ? (
                      <span className="font-medium text-emerald-600 tabular-nums dark:text-emerald-400">
                        Last: {ex.last_weight !== null ? `${ex.last_weight} kg` : 'BW'}
                        {ex.last_reps !== null ? ` × ${ex.last_reps}` : ''}
                      </span>
                    ) : ex.default_weight !== null ? (
                      <span className="tabular-nums">Start: {ex.default_weight} kg</span>
                    ) : (
                      <span>Bodyweight</span>
                    )}
                    <span>Rest {ex.rest_seconds}s</span>
                  </div>
                  {ex.notes && (
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{ex.notes}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
