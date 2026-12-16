import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { DayManager } from './DayManager';
import { ExportControls } from './ExportControls';

interface AdminTabProps {
  onMutated: () => void;
}

export function AdminTab({ onMutated }: AdminTabProps) {
  const [reloadKey, setReloadKey] = useState(0);

  const handleImported = () => {
    setReloadKey((k) => k + 1);
    onMutated();
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 pb-16">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Routine & Exercise Admin
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure your training split, reorder exercises via drag-and-drop or arrows, and
            import or export backups.
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 self-start rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>Soft-archiving preserves all past workout logs</span>
        </div>
      </div>

      <DayManager reloadKey={reloadKey} onMutated={onMutated} />
      <ExportControls onImported={handleImported} />
    </div>
  );
}
