import { useState, type FormEvent } from 'react';
import { Save, X } from 'lucide-react';
import type { Exercise, ExerciseCreatePayload, ExerciseUpdatePayload } from '../../api/types';

interface ExerciseFormProps {
  initial?: Exercise | null;
  dayName: string;
  onSubmit: (payload: ExerciseCreatePayload | ExerciseUpdatePayload) => Promise<void>;
  onCancel: () => void;
}

const REP_PRESETS = ['5', '6-8', '8-12', '10-15', '12-15', 'AMRAP'];
const REST_PRESETS = [45, 60, 90, 120, 180];

export function ExerciseForm({ initial, dayName, onSubmit, onCancel }: ExerciseFormProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [targetSets, setTargetSets] = useState(String(initial?.target_sets ?? 3));
  const [targetReps, setTargetReps] = useState(initial?.target_reps ?? '8-12');
  const [defaultWeight, setDefaultWeight] = useState(
    initial?.default_weight !== null && initial?.default_weight !== undefined
      ? String(initial.default_weight)
      : '',
  );
  const [restSeconds, setRestSeconds] = useState(String(initial?.rest_seconds ?? 90));
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedReps = targetReps.trim();
    if (!trimmedName) {
      setError('Exercise name is required.');
      return;
    }
    if (!trimmedReps) {
      setError('Target reps is required.');
      return;
    }

    const parsedSets = Math.max(1, Math.min(50, Math.floor(Number(targetSets) || 3)));
    const parsedRest = Math.max(0, Math.min(3600, Math.floor(Number(restSeconds) || 0)));
    const parsedWeight = defaultWeight.trim() === '' ? null : Number(defaultWeight);
    if (parsedWeight !== null && (Number.isNaN(parsedWeight) || parsedWeight < 0)) {
      setError('Default weight must be a valid non-negative number (or blank for bodyweight).');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        name: trimmedName,
        target_sets: parsedSets,
        target_reps: trimmedReps,
        default_weight: parsedWeight,
        rest_seconds: parsedRest,
        notes: notes.trim() || null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save exercise.');
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="exercise-form-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-obsidian-700 dark:bg-obsidian-850">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-obsidian-700">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              {dayName}
            </p>
            <h3
              id="exercise-form-title"
              className="text-lg font-extrabold text-slate-900 dark:text-white"
            >
              {initial ? 'Edit Exercise' : 'Add Exercise'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close form"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-obsidian-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-200">
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="ex-name"
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
            >
              Exercise Name *
            </label>
            <input
              id="ex-name"
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Incline Dumbbell Press"
              className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm font-medium text-slate-900 focus:border-amber-500 focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="ex-sets"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
              >
                Target Sets
              </label>
              <input
                id="ex-sets"
                type="number"
                min={1}
                max={50}
                required
                value={targetSets}
                onChange={(e) => setTargetSets(e.target.value)}
                className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm font-bold text-slate-900 tabular-nums focus:border-amber-500 focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white"
              />
            </div>

            <div>
              <label
                htmlFor="ex-weight"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
              >
                Default Weight (kg)
              </label>
              <input
                id="ex-weight"
                type="number"
                step="0.5"
                min={0}
                value={defaultWeight}
                onChange={(e) => setDefaultWeight(e.target.value)}
                placeholder="Bodyweight"
                className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm font-bold text-slate-900 tabular-nums placeholder:font-normal placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="ex-reps"
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
            >
              Target Reps
            </label>
            <input
              id="ex-reps"
              type="text"
              required
              value={targetReps}
              onChange={(e) => setTargetReps(e.target.value)}
              placeholder='e.g., "8-12", "10", "AMRAP"'
              className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm font-medium text-slate-900 focus:border-amber-500 focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white"
            />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {REP_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTargetReps(preset)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    targetReps === preset
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-obsidian-800 dark:text-slate-300'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="ex-rest"
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
            >
              Rest Timer (seconds)
            </label>
            <input
              id="ex-rest"
              type="number"
              min={0}
              max={3600}
              value={restSeconds}
              onChange={(e) => setRestSeconds(e.target.value)}
              className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm font-bold text-slate-900 tabular-nums focus:border-amber-500 focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white"
            />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {REST_PRESETS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setRestSeconds(String(sec))}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors ${
                    Number(restSeconds) === sec
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-obsidian-800 dark:text-slate-300'
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="ex-notes"
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
            >
              Setup & Execution Notes (optional)
            </label>
            <textarea
              id="ex-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Seat pin #4, neutral grip, pause 1s at bottom..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white"
            />
          </div>

          <div className="flex gap-2.5 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-slate-200 bg-slate-100 text-sm font-semibold text-slate-700 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Saving...' : initial ? 'Save Changes' : 'Add Exercise'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
