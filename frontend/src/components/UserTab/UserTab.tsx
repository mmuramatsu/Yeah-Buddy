import { Suspense, lazy, useState } from 'react';
import { BarChart3, Dumbbell } from 'lucide-react';
import type { ActiveWorkoutController } from '../../hooks/useActiveWorkout';
import type { RestTimerController } from '../../hooks/useRestTimer';
import { TodayWorkout } from './TodayWorkout';
import { WorkoutSummaryModal } from './WorkoutSummaryModal';

const StatsView = lazy(() =>
  import('./StatsView').then((mod) => ({ default: mod.StatsView })),
);

export type UserSubView = 'workout' | 'stats';

interface UserTabProps {
  workout: ActiveWorkoutController;
  restTimer: RestTimerController;
  refreshSignal: number;
  onGoToAdmin: () => void;
}

export function UserTab({
  workout,
  restTimer,
  refreshSignal,
  onGoToAdmin,
}: UserTabProps) {
  const [subView, setSubView] = useState<UserSubView>('workout');

  return (
    <div className="mx-auto w-full max-w-2xl">
      {/* Sub-navigation Switcher: Today's Workout | Stats & History */}
      <div className="mb-4 grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm dark:border-obsidian-700 dark:bg-obsidian-850">
        <button
          type="button"
          onClick={() => setSubView('workout')}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl text-sm font-bold transition-all ${
            subView === 'workout'
              ? 'bg-amber-500 text-slate-950 shadow-sm'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
          }`}
        >
          <Dumbbell className="h-4 w-4" />
          <span>Today’s Workout</span>
          {workout.session && subView !== 'workout' && (
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubView('stats')}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl text-sm font-bold transition-all ${
            subView === 'stats'
              ? 'bg-amber-500 text-slate-950 shadow-sm'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
          }`}
        >
          <BarChart3 className="h-4 w-4" />
          <span>Stats & History</span>
        </button>
      </div>

      {subView === 'workout' ? (
        <TodayWorkout
          workout={workout}
          restTimer={restTimer}
          refreshSignal={refreshSignal}
          onGoToAdmin={onGoToAdmin}
        />
      ) : (
        <Suspense
          fallback={
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="h-24 animate-pulse rounded-2xl bg-slate-200 dark:bg-obsidian-800" />
                <div className="h-24 animate-pulse rounded-2xl bg-slate-200 dark:bg-obsidian-800" />
                <div className="h-24 animate-pulse rounded-2xl bg-slate-200 dark:bg-obsidian-800" />
              </div>
              <div className="h-64 animate-pulse rounded-2xl bg-slate-200 dark:bg-obsidian-800" />
            </div>
          }
        >
          <StatsView refreshSignal={refreshSignal} />
        </Suspense>
      )}

      {/* Post-Workout Summary Modal (FR-07) */}
      {workout.lastCompletedSummary && (
        <WorkoutSummaryModal
          summary={workout.lastCompletedSummary}
          onClose={workout.clearSummary}
          onViewStats={() => {
            workout.clearSummary();
            setSubView('stats');
          }}
        />
      )}
    </div>
  );
}
