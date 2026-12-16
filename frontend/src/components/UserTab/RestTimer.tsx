import { CheckCircle2, Minus, Plus, SkipForward, Timer, Volume2, VolumeX } from 'lucide-react';
import type { RestTimerController } from '../../hooks/useRestTimer';

function formatClock(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

interface RestTimerProps {
  timer: RestTimerController;
}

export function RestTimer({ timer }: RestTimerProps) {
  if (!timer.isActive) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[74px] left-3 right-3 z-40 mx-auto max-w-xl md:bottom-5 md:left-auto md:right-6 md:w-[400px]"
    >
      <div
        className={`relative overflow-hidden rounded-2xl border shadow-2xl backdrop-blur-md transition-colors ${
          timer.isFinished
            ? 'border-emerald-500/60 bg-emerald-950/95 text-emerald-50'
            : 'border-amber-500/40 bg-obsidian-850/95 text-slate-100'
        }`}
      >
        {/* Top progress bar */}
        <div className="h-1 w-full bg-slate-800/80">
          <div
            className={`h-full transition-all duration-200 ${
              timer.isFinished ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
            style={{ width: `${timer.progress}%` }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                timer.isFinished
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-400'
              }`}
            >
              {timer.isFinished ? <CheckCircle2 className="h-5 w-5" /> : <Timer className="h-5 w-5" />}
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-slate-400">
                {timer.isFinished ? 'Rest Complete — Let’s Go!' : `Rest · ${timer.exerciseName}`}
              </p>
              <p className="text-2xl font-bold leading-tight tracking-tight tabular-nums">
                {timer.isFinished ? '0:00' : formatClock(timer.remainingSeconds)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {!timer.isFinished && (
              <>
                <button
                  type="button"
                  onClick={() => timer.adjust(-15)}
                  aria-label="Subtract 15 seconds"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-obsidian-800 px-2 text-xs font-semibold text-slate-200 active:scale-95 hover:border-slate-500"
                >
                  <Minus className="mr-0.5 h-3.5 w-3.5" />
                  15s
                </button>
                <button
                  type="button"
                  onClick={() => timer.adjust(15)}
                  aria-label="Add 15 seconds"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-obsidian-800 px-2 text-xs font-semibold text-slate-200 active:scale-95 hover:border-slate-500"
                >
                  <Plus className="mr-0.5 h-3.5 w-3.5" />
                  15s
                </button>
              </>
            )}

            <button
              type="button"
              onClick={timer.toggleMute}
              aria-label={timer.muted ? 'Unmute rest timer' : 'Mute rest timer'}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-obsidian-800 text-slate-300 active:scale-95 hover:text-white"
            >
              {timer.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={timer.skip}
              aria-label="Skip rest timer"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl bg-amber-500 px-3 text-xs font-bold text-slate-950 active:scale-95 hover:bg-amber-400"
            >
              <SkipForward className="h-4 w-4" />
              <span className="hidden sm:inline">{timer.isFinished ? 'Done' : 'Skip'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
