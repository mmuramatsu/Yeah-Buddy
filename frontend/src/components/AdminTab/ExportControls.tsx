import { useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileCode2,
  FileJson,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import type {
  ImportExerciseItem,
  ImportTrainingDayItem,
  RoutineImportMode,
} from '../../api/types';

interface ExportControlsProps {
  onImported: () => void;
}

interface ParsedImportPreview {
  filename: string;
  days: ImportTrainingDayItem[];
  totalExercises: number;
  sourceKind: 'routine' | 'full_export';
}

function normalizeExercise(raw: Record<string, unknown>, idx: number, dayName: string): ImportExerciseItem {
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) {
    throw new Error(`Day "${dayName}", exercise #${idx + 1}: missing required "name".`);
  }

  const rawSets = raw.target_sets !== undefined ? Number(raw.target_sets) : 3;
  if (!Number.isFinite(rawSets) || rawSets < 1 || rawSets > 50) {
    throw new Error(`Exercise "${name}": "target_sets" must be an integer between 1 and 50.`);
  }

  const targetReps =
    raw.target_reps !== undefined && raw.target_reps !== null
      ? String(raw.target_reps).trim()
      : '8-12';
  if (!targetReps) {
    throw new Error(`Exercise "${name}": "target_reps" cannot be empty.`);
  }

  let defaultWeight: number | null = null;
  if (raw.default_weight !== undefined && raw.default_weight !== null && raw.default_weight !== '') {
    const parsed = Number(raw.default_weight);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new Error(`Exercise "${name}": "default_weight" must be a non-negative number or null.`);
    }
    defaultWeight = parsed;
  }

  const rawRest = raw.rest_seconds !== undefined ? Number(raw.rest_seconds) : 90;
  if (!Number.isFinite(rawRest) || rawRest < 0 || rawRest > 3600) {
    throw new Error(`Exercise "${name}": "rest_seconds" must be between 0 and 3600.`);
  }

  const notes =
    typeof raw.notes === 'string' && raw.notes.trim().length > 0 ? raw.notes.trim() : null;

  return {
    name,
    target_sets: Math.floor(rawSets),
    target_reps: targetReps,
    default_weight: defaultWeight,
    rest_seconds: Math.floor(rawRest),
    notes,
  };
}

function parseRoutineJson(rawText: string, filename: string): ParsedImportPreview {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('File is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('JSON root must be an object containing a "days" array.');
  }

  const obj = parsed as Record<string, unknown>;

  // Format 1: Canonical Yeah!Buddy Routine JSON ({ "days": [ { "name": ..., "exercises": [...] } ] })
  if (Array.isArray(obj.days)) {
    if (obj.days.length === 0) {
      throw new Error('The "days" array is empty.');
    }
    const days: ImportTrainingDayItem[] = obj.days.map((rawDay, dIdx) => {
      if (!rawDay || typeof rawDay !== 'object') {
        throw new Error(`Day #${dIdx + 1} must be an object.`);
      }
      const d = rawDay as Record<string, unknown>;
      const dayName = typeof d.name === 'string' ? d.name.trim() : '';
      if (!dayName) {
        throw new Error(`Day #${dIdx + 1} is missing a valid "name".`);
      }
      const rawExercises = Array.isArray(d.exercises) ? d.exercises : [];
      const exercises = rawExercises.map((ex, eIdx) => {
        if (!ex || typeof ex !== 'object') {
          throw new Error(`Day "${dayName}", exercise #${eIdx + 1} must be an object.`);
        }
        return normalizeExercise(ex as Record<string, unknown>, eIdx, dayName);
      });
      return { name: dayName, exercises };
    });

    const totalExercises = days.reduce((sum, d) => sum + d.exercises.length, 0);
    return { filename, days, totalExercises, sourceKind: 'routine' };
  }

  // Format 2: Re-importing active routines from a Yeah!Buddy Full JSON Export
  if (Array.isArray(obj.training_days) && Array.isArray(obj.exercises)) {
    const rawDays = (obj.training_days as Record<string, unknown>[])
      .filter((d) => d.is_active === undefined || Boolean(d.is_active))
      .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0));

    if (rawDays.length === 0) {
      throw new Error('No active training days found in this export file.');
    }

    const rawExercises = (obj.exercises as Record<string, unknown>[]).filter(
      (e) => !e.is_archived,
    );

    const days: ImportTrainingDayItem[] = rawDays.map((d, dIdx) => {
      const dayName = typeof d.name === 'string' ? d.name.trim() : '';
      if (!dayName) {
        throw new Error(`Exported day #${dIdx + 1} has no name.`);
      }
      const dayEx = rawExercises
        .filter((e) => e.training_day_id === d.id)
        .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
        .map((e, eIdx) => normalizeExercise(e, eIdx, dayName));
      return { name: dayName, exercises: dayEx };
    });

    const totalExercises = days.reduce((sum, d) => sum + d.exercises.length, 0);
    return { filename, days, totalExercises, sourceKind: 'full_export' };
  }

  throw new Error(
    'Unrecognized JSON format. Expected { "days": [{ "name": "...", "exercises": [...] }] } or a Yeah!Buddy JSON export.',
  );
}

const TEMPLATE_JSON = {
  days: [
    {
      name: 'Day 1 - Push',
      exercises: [
        {
          name: 'Incline Dumbbell Press',
          target_sets: 3,
          target_reps: '8-12',
          default_weight: 22.5,
          rest_seconds: 90,
          notes: 'Bench notch 3, control eccentric',
        },
      ],
    },
  ],
};

export function ExportControls({ onImported }: ExportControlsProps) {
  const [busy, setBusy] = useState<'json' | 'sqlite' | 'import' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [preview, setPreview] = useState<ParsedImportPreview | null>(null);
  const [importMode, setImportMode] = useState<RoutineImportMode>('replace_active');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleDownload = async (kind: 'json' | 'sqlite') => {
    setBusy(kind);
    setFeedback(null);
    try {
      const filename = await api.downloadExport(kind);
      setFeedback({ kind: 'ok', text: `Downloaded ${filename}` });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Download failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([JSON.stringify(TEMPLATE_JSON, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'yeah-buddy-routine-template.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input so re-selecting the same file works cleanly
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    try {
      const text = await file.text();
      const parsed = parseRoutineJson(text, file.name);
      setImportMode('replace_active');
      setPreview(parsed);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to parse routine JSON.',
      });
    }
  };

  const handleConfirmImport = async () => {
    if (!preview) return;
    setBusy('import');
    setFeedback(null);
    try {
      const result = await api.importRoutines({
        mode: importMode,
        days: preview.days,
      });
      setPreview(null);
      const archivedNote =
        result.archived_days_count > 0
          ? ` (archived ${result.archived_days_count} previous active ${
              result.archived_days_count === 1 ? 'day' : 'days'
            })`
          : '';
      setFeedback({
        kind: 'ok',
        text: `Imported ${result.imported_days_count} training days & ${result.imported_exercises_count} exercises${archivedNote}.`,
      });
      onImported();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Routine import failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-obsidian-700 dark:bg-obsidian-850 sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Data Import, Backup & Export
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Import a training split from JSON, or download a JSON / SQLite backup of all routines
            and workout history.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadTemplate}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-600 hover:border-amber-500/50 hover:text-amber-600 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-slate-300 dark:hover:text-amber-400"
        >
          <FileCode2 className="h-3.5 w-3.5" />
          <span>JSON Template</span>
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Choose routine JSON file to import"
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => fileInputRef.current?.click()}
          className="flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 text-sm font-bold text-amber-800 transition-all hover:border-amber-500 hover:bg-amber-500/20 active:scale-[0.99] disabled:opacity-60 dark:text-amber-300"
        >
          <Upload className="h-5 w-5 text-amber-500" />
          <span>{busy === 'import' ? 'Importing...' : 'Import Routine JSON'}</span>
        </button>

        <button
          type="button"
          disabled={busy !== null}
          onClick={() => handleDownload('json')}
          className="flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm font-bold text-slate-800 transition-all hover:border-amber-500/60 hover:bg-amber-500/5 active:scale-[0.99] disabled:opacity-60 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-slate-100"
        >
          <FileJson className="h-5 w-5 text-amber-500" />
          <span>{busy === 'json' ? 'Preparing JSON...' : 'Download JSON Export'}</span>
          <Download className="ml-auto h-4 w-4 text-slate-400" />
        </button>

        <button
          type="button"
          disabled={busy !== null}
          onClick={() => handleDownload('sqlite')}
          className="flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm font-bold text-slate-800 transition-all hover:border-emerald-500/60 hover:bg-emerald-500/5 active:scale-[0.99] disabled:opacity-60 dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-slate-100"
        >
          <Database className="h-5 w-5 text-emerald-500" />
          <span>{busy === 'sqlite' ? 'Snapshotting SQLite...' : 'Download SQLite (.db)'}</span>
          <Download className="ml-auto h-4 w-4 text-slate-400" />
        </button>
      </div>

      {feedback && (
        <div
          className={`mt-3 flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium ${
            feedback.kind === 'ok'
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/15 text-rose-700 dark:text-rose-200'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Import Preview & Confirmation Modal */}
      {preview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-preview-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 backdrop-blur-sm sm:items-center sm:p-4"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-obsidian-700 dark:bg-obsidian-850">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-obsidian-700">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  {preview.filename}
                </p>
                <h3
                  id="import-preview-title"
                  className="text-lg font-extrabold text-slate-900 dark:text-white"
                >
                  Confirm Routine Import
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                aria-label="Close import preview"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-obsidian-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              {/* Summary badge */}
              <div className="flex items-center justify-between rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
                <span className="font-bold text-amber-800 dark:text-amber-200">
                  {preview.days.length} training {preview.days.length === 1 ? 'day' : 'days'} ·{' '}
                  {preview.totalExercises} exercises
                </span>
                {preview.sourceKind === 'full_export' && (
                  <span className="rounded-lg bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                    From Export
                  </span>
                )}
              </div>

              {/* Days & Exercises preview list */}
              <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                {preview.days.map((day, idx) => (
                  <div
                    key={`${day.name}-${idx}`}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-obsidian-700 dark:bg-obsidian-900"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {day.name}
                      </span>
                      <span className="shrink-0 text-xs font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                        {day.exercises.length} exercises
                      </span>
                    </div>
                    {day.exercises.length > 0 && (
                      <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
                        {day.exercises.map((e) => e.name).join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              {/* Import Mode Selector */}
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Import Mode
                </p>

                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${
                    importMode === 'replace_active'
                      ? 'border-amber-500 bg-amber-500/10'
                      : 'border-slate-200 bg-slate-50 dark:border-obsidian-700 dark:bg-obsidian-900'
                  }`}
                >
                  <input
                    type="radio"
                    name="import-mode"
                    value="replace_active"
                    checked={importMode === 'replace_active'}
                    onChange={() => setImportMode('replace_active')}
                    className="mt-1 accent-amber-500"
                  />
                  <div>
                    <span className="block text-sm font-bold text-slate-900 dark:text-white">
                      Replace active split (Recommended)
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Soft-archives your existing active training days (all historical workout logs
                      stay safe) and activates this new split.
                    </span>
                  </div>
                </label>

                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${
                    importMode === 'append'
                      ? 'border-amber-500 bg-amber-500/10'
                      : 'border-slate-200 bg-slate-50 dark:border-obsidian-700 dark:bg-obsidian-900'
                  }`}
                >
                  <input
                    type="radio"
                    name="import-mode"
                    value="append"
                    checked={importMode === 'append'}
                    onChange={() => setImportMode('append')}
                    className="mt-1 accent-amber-500"
                  />
                  <div>
                    <span className="block text-sm font-bold text-slate-900 dark:text-white">
                      Append to existing split
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Keeps current active training days and adds the imported days after them.
                    </span>
                  </div>
                </label>
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={busy === 'import'}
                  onClick={() => setPreview(null)}
                  className="flex min-h-[48px] flex-1 items-center justify-center rounded-xl border border-slate-200 bg-slate-100 text-sm font-semibold text-slate-700 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy === 'import'}
                  onClick={handleConfirmImport}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-60"
                >
                  <Upload className="h-4 w-4" />
                  {busy === 'import' ? 'Importing...' : 'Confirm Import'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
