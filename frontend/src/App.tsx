import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Cloud,
  CloudOff,
  Dumbbell,
  Moon,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Sun,
  WifiOff,
} from 'lucide-react';
import { subscribeAuthExpired } from './api/client';
import { AdminTab } from './components/AdminTab/AdminTab';
import { RestTimer } from './components/UserTab/RestTimer';
import { UserTab } from './components/UserTab/UserTab';
import { useActiveWorkout, type SyncStatus } from './hooks/useActiveWorkout';
import { useRestTimer } from './hooks/useRestTimer';
import { useTheme } from './hooks/useTheme';

type TopTab = 'user' | 'admin';

function SyncIndicator({
  status,
  pendingCount,
  isOnline,
  onRetry,
}: {
  status: SyncStatus;
  pendingCount: number;
  isOnline: boolean;
  onRetry: () => void;
}) {
  if (!isOnline || status === 'offline') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
        title="Offline: workout changes are safely buffered locally"
      >
        <WifiOff className="h-3.5 w-3.5" />
        <span>Offline{pendingCount > 0 ? ` · ${pendingCount}` : ''}</span>
      </span>
    );
  }

  if (status === 'syncing') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-600 dark:text-sky-300">
        <RefreshCw className="h-3 w-3 animate-spin" />
        <span>Syncing</span>
      </span>
    );
  }

  if (status === 'pending' || status === 'error') {
    return (
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
        title="Tap to retry syncing buffered changes"
      >
        {status === 'error' ? (
          <AlertCircle className="h-3.5 w-3.5" />
        ) : (
          <CloudOff className="h-3.5 w-3.5" />
        )}
        <span>Retry ({pendingCount || 1})</span>
      </button>
    );
  }

  if (status === 'synced') {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
        title="All sets synced to database"
      >
        <Cloud className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Synced</span>
      </span>
    );
  }

  return null;
}

export function App() {
  const [activeTab, setActiveTab] = useState<TopTab>('user');
  const [refreshSignal, setRefreshSignal] = useState<number>(0);
  const [authExpired, setAuthExpired] = useState<boolean>(false);

  const { theme, toggleTheme } = useTheme();
  const restTimer = useRestTimer();

  const bumpRefresh = useCallback(() => {
    setRefreshSignal((n) => n + 1);
  }, []);

  // FR-02: Lifted above tab switcher so User <-> Admin switching preserves in-progress workout
  const workout = useActiveWorkout(bumpRefresh);

  // FR-15: Detect expired Cloudflare Access session while preserving localStorage workout state
  useEffect(() => {
    return subscribeAuthExpired(() => {
      setAuthExpired(true);
    });
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-obsidian-900 dark:text-slate-100">
      {/* Persistent Top Header (Desktop Full Nav + Mobile Brand & Status Bar) */}
      <header className="pt-safe sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md dark:border-obsidian-700/80 dark:bg-obsidian-950/90">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
          {/* Brand */}
          <button
            type="button"
            onClick={() => setActiveTab('user')}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-600 text-slate-950 shadow-md shadow-amber-500/20">
              <Dumbbell className="h-5 w-5 stroke-[2.5]" />
            </div>
            <div>
              <span className="block text-base font-black leading-none tracking-tight text-slate-900 dark:text-white">
                Yeah!<span className="text-amber-500">Buddy</span>
              </span>
              <span className="hidden text-[10px] font-semibold uppercase tracking-widest text-slate-400 sm:block">
                Personal Gym Trainer
              </span>
            </div>
          </button>

          {/* Desktop Tab Switcher (FR-01) */}
          <nav aria-label="Main navigation" className="hidden items-center gap-1.5 md:flex">
            <button
              type="button"
              onClick={() => setActiveTab('user')}
              className={`flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-sm font-bold transition-all ${
                activeTab === 'user'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-obsidian-800 dark:hover:text-white'
              }`}
            >
              <Dumbbell className="h-4 w-4" />
              <span>User</span>
              {workout.session && (
                <span
                  className={`h-2 w-2 rounded-full ${
                    activeTab === 'user' ? 'bg-slate-950' : 'animate-pulse bg-emerald-400'
                  }`}
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className={`flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-sm font-bold transition-all ${
                activeTab === 'admin'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-obsidian-800 dark:hover:text-white'
              }`}
            >
              <Settings2 className="h-4 w-4" />
              <span>Admin</span>
            </button>
          </nav>

          {/* Right Controls: Sync Indicator + Theme Toggle */}
          <div className="flex items-center gap-2">
            {workout.session && activeTab === 'admin' && (
              <button
                type="button"
                onClick={() => setActiveTab('user')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-bold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
              >
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                <span>Resume Workout</span>
              </button>
            )}

            <SyncIndicator
              status={workout.syncStatus}
              pendingCount={workout.pendingCount}
              isOnline={workout.isOnline}
              onRetry={() => workout.retrySyncNow()}
            />

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:text-amber-500 dark:border-obsidian-700 dark:bg-obsidian-850 dark:text-slate-300 dark:hover:text-amber-400"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Cloudflare Access Re-Authentication Banner (FR-15) */}
      {authExpired && (
        <div
          role="alert"
          className="border-b border-amber-500/40 bg-amber-500/15 px-4 py-3 text-amber-900 dark:text-amber-100"
        >
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs sm:text-sm">
              <ShieldAlert className="h-5 w-5 shrink-0 text-amber-500" />
              <span>
                <strong>Session expired:</strong> Your workout progress is safely preserved on this
                device. Reload to re-authenticate with Cloudflare Access.
              </span>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-bold text-slate-950 hover:bg-amber-400"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reload & Sign In
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-24 pt-4 md:pb-10 md:pt-6">
        {activeTab === 'user' ? (
          <UserTab
            workout={workout}
            restTimer={restTimer}
            refreshSignal={refreshSignal}
            onGoToAdmin={() => setActiveTab('admin')}
          />
        ) : (
          <AdminTab onMutated={bumpRefresh} />
        )}
      </main>

      {/* Global Non-Blocking Rest Timer (persists across User & Admin tabs - FR-02 & FR-06) */}
      <RestTimer timer={restTimer} />

      {/* Mobile Persistent Bottom Navigation Bar (FR-01, NFR-01 >= 44px touch targets) */}
      <nav
        aria-label="Mobile navigation"
        className="pb-safe fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200/90 bg-white/95 backdrop-blur-md dark:border-obsidian-700/90 dark:bg-obsidian-950/95 md:hidden"
      >
        <div className="grid grid-cols-2">
          <button
            type="button"
            onClick={() => setActiveTab('user')}
            className={`relative flex min-h-[60px] flex-col items-center justify-center gap-1 text-xs font-bold transition-colors ${
              activeTab === 'user'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {activeTab === 'user' && (
              <span className="absolute top-0 h-0.5 w-16 rounded-full bg-amber-500" />
            )}
            <div className="relative">
              <Dumbbell className="h-5 w-5" />
              {workout.session && (
                <span className="absolute -right-1.5 -top-1 h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-400 ring-2 ring-white dark:ring-obsidian-950" />
              )}
            </div>
            <span>User</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('admin')}
            className={`relative flex min-h-[60px] flex-col items-center justify-center gap-1 text-xs font-bold transition-colors ${
              activeTab === 'admin'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {activeTab === 'admin' && (
              <span className="absolute top-0 h-0.5 w-16 rounded-full bg-amber-500" />
            )}
            <Settings2 className="h-5 w-5" />
            <span>Admin</span>
          </button>
        </div>
      </nav>
    </div>
  );
}

export default App;
