import { useState } from 'react';
import { CheckCircle2, Database, Download, FileJson } from 'lucide-react';
import { api } from '../../api/client';

export function ExportControls() {
  const [busy, setBusy] = useState<'json' | 'sqlite' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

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

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-obsidian-700 dark:bg-obsidian-850 sm:p-5">
      <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Data Backup & Export
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Download all workout splits and training history as JSON or a consistent SQLite database
            snapshot.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
          className={`mt-3 flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium ${
            feedback.kind === 'ok'
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/15 text-rose-700 dark:text-rose-200'
          }`}
        >
          {feedback.kind === 'ok' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}
    </section>
  );
}
