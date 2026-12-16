import { BarChart3, CheckCircle2, Clock, Dumbbell, Flame, Trophy } from 'lucide-react';
import type { WorkoutSummary } from '../../api/types';

interface WorkoutSummaryModalProps {
  summary: WorkoutSummary;
  onClose: () => void;
  onViewStats: () => void;
}

export function WorkoutSummaryModal({
  summary,
  onClose,
  onViewStats,
}: WorkoutSummaryModalProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="workout-summary-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-emerald-500/30 bg-white shadow-2xl dark:bg-obsidian-850">
        {/* Top Hero Banner */}
        <div className="bg-gradient-to-br from-emerald-500/20 via-amber-500/10 to-transparent px-6 pb-5 pt-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-500 ring-1 ring-emerald-500/40">
            <Trophy className="h-7 w-7" />
          </div>
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-400">
            Yeah!Buddy · Workout Complete
          </p>
          <h2
            id="workout-summary-title"
            className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white"
          >
            {summary.day_name_snapshot}
          </h2>
        </div>

        {/* Metrics Grid */}
        <div className="grid grid-cols-2 gap-3 px-6 py-4">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-obsidian-700 dark:bg-obsidian-900">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <Clock className="h-3.5 w-3.5 text-amber-500" />
              Duration
            </div>
            <p className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums dark:text-white">
              {summary.duration_minutes} <span className="text-sm font-medium text-slate-400">min</span>
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-obsidian-700 dark:bg-obsidian-900">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              Completion
            </div>
            <p className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums dark:text-white">
              {summary.completion_rate}%
            </p>
            <p className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {summary.completed_sets} / {summary.total_sets} sets
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-obsidian-700 dark:bg-obsidian-900">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <Dumbbell className="h-3.5 w-3.5 text-sky-500" />
              Total Volume
            </div>
            <p className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums dark:text-white">
              {summary.total_volume.toLocaleString()}{' '}
              <span className="text-sm font-medium text-slate-400">kg</span>
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-obsidian-700 dark:bg-obsidian-900">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <Flame className="h-3.5 w-3.5 text-orange-500" />
              Total Reps
            </div>
            <p className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums dark:text-white">
              {summary.total_reps.toLocaleString()}
            </p>
          </div>
        </div>

        {summary.notes && (
          <div className="mx-6 mb-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-slate-300">
            <span className="font-semibold text-slate-800 dark:text-slate-100">Notes: </span>
            {summary.notes}
          </div>
        )}

        <div className="flex gap-2.5 px-6 pb-6 pt-2">
          <button
            type="button"
            onClick={onViewStats}
            className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-100 px-4 text-sm font-semibold text-slate-800 active:scale-[0.98] hover:bg-slate-200 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-slate-100 dark:hover:bg-obsidian-700"
          >
            <BarChart3 className="h-4 w-4" />
            View Stats
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[48px] flex-1 items-center justify-center rounded-2xl bg-amber-500 px-4 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/20 active:scale-[0.98] hover:bg-amber-400"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
