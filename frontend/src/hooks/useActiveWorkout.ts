import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, CloudflareAuthExpiredError, api } from '../api/client';
import type {
  ExerciseLog,
  ExerciseLogUpsertItem,
  WorkoutSession,
  WorkoutSummary,
} from '../api/types';

const STORAGE_KEY = 'yeahbuddy:active_workout_v1';

export type SyncStatus = 'idle' | 'synced' | 'syncing' | 'pending' | 'offline' | 'error';

interface PendingFinishPayload {
  status: 'completed' | 'abandoned';
  notes: string | null;
}

interface PendingDeleteItem {
  exercise_id: number;
  set_number: number;
}

interface PersistedActiveWorkout {
  session: WorkoutSession;
  dirtyLogs: Record<string, ExerciseLogUpsertItem>;
  deletedLogs?: Record<string, PendingDeleteItem>;
  pendingFinish: PendingFinishPayload | null;
  updatedAt: string;
}

function logKey(exerciseId: number, setNumber: number): string {
  return `${exerciseId}:${setNumber}`;
}

function readPersistedWorkout(): PersistedActiveWorkout | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedActiveWorkout;
    if (!parsed?.session?.id) return null;
    return {
      session: parsed.session,
      dirtyLogs: parsed.dirtyLogs || {},
      deletedLogs: parsed.deletedLogs || {},
      pendingFinish: parsed.pendingFinish || null,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function writePersistedWorkout(data: PersistedActiveWorkout | null): void {
  try {
    if (!data) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export interface ActiveWorkoutController {
  session: WorkoutSession | null;
  isHydrating: boolean;
  isOnline: boolean;
  syncStatus: SyncStatus;
  pendingCount: number;
  lastError: string | null;
  lastCompletedSummary: WorkoutSummary | null;
  pendingFinishStatus: 'completed' | 'abandoned' | null;
  clearSummary: () => void;
  refreshFromServer: () => Promise<void>;
  startWorkout: (trainingDayId: number) => Promise<WorkoutSession>;
  updateSet: (
    exerciseId: number,
    setNumber: number,
    patch: {
      weight_used?: number | null;
      reps_done?: number | null;
      is_completed?: boolean;
    },
    options?: { immediate?: boolean },
  ) => void;
  toggleAllExerciseSets: (exerciseId: number, completed: boolean) => void;
  addExtraSet: (exerciseId: number) => void;
  removeExtraSet: (exerciseId: number, setNumber: number) => void;
  finishWorkout: (
    status: 'completed' | 'abandoned',
    notes?: string | null,
  ) => Promise<{ summary: WorkoutSummary | null; queuedOffline: boolean }>;
  retrySyncNow: () => Promise<void>;
}

export function useActiveWorkout(onWorkoutFinished?: () => void): ActiveWorkoutController {
  const initialPersisted = useMemo(() => readPersistedWorkout(), []);

  const [session, setSession] = useState<WorkoutSession | null>(initialPersisted?.session ?? null);
  const [dirtyLogs, setDirtyLogs] = useState<Record<string, ExerciseLogUpsertItem>>(
    initialPersisted?.dirtyLogs ?? {},
  );
  const [deletedLogs, setDeletedLogs] = useState<Record<string, PendingDeleteItem>>(
    initialPersisted?.deletedLogs ?? {},
  );
  const [pendingFinish, setPendingFinish] = useState<PendingFinishPayload | null>(
    initialPersisted?.pendingFinish ?? null,
  );
  const [isHydrating, setIsHydrating] = useState<boolean>(true);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() => {
    const dirtyCount =
      Object.keys(initialPersisted?.dirtyLogs ?? {}).length +
      Object.keys(initialPersisted?.deletedLogs ?? {}).length;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 'offline';
    if (dirtyCount > 0 || initialPersisted?.pendingFinish) return 'pending';
    return initialPersisted?.session ? 'synced' : 'idle';
  });
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastCompletedSummary, setLastCompletedSummary] = useState<WorkoutSummary | null>(null);

  // Refs for synchronous access inside timers/callbacks without stale closures
  const sessionRef = useRef<WorkoutSession | null>(session);
  const dirtyLogsRef = useRef<Record<string, ExerciseLogUpsertItem>>(dirtyLogs);
  const deletedLogsRef = useRef<Record<string, PendingDeleteItem>>(deletedLogs);
  const pendingFinishRef = useRef<PendingFinishPayload | null>(pendingFinish);
  const syncInFlightRef = useRef<boolean>(false);
  const debounceTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef<number>(0);
  const onWorkoutFinishedRef = useRef(onWorkoutFinished);

  onWorkoutFinishedRef.current = onWorkoutFinished;

  const commitState = useCallback(
    (
      nextSession: WorkoutSession | null,
      nextDirty: Record<string, ExerciseLogUpsertItem>,
      nextPendingFinish: PendingFinishPayload | null,
      nextDeleted: Record<string, PendingDeleteItem> = deletedLogsRef.current,
    ) => {
      const finalDeleted = nextSession ? nextDeleted : {};
      sessionRef.current = nextSession;
      dirtyLogsRef.current = nextDirty;
      deletedLogsRef.current = finalDeleted;
      pendingFinishRef.current = nextPendingFinish;

      setSession(nextSession);
      setDirtyLogs(nextDirty);
      setDeletedLogs(finalDeleted);
      setPendingFinish(nextPendingFinish);

      if (nextSession) {
        writePersistedWorkout({
          session: nextSession,
          dirtyLogs: nextDirty,
          deletedLogs: finalDeleted,
          pendingFinish: nextPendingFinish,
          updatedAt: new Date().toISOString(),
        });
      } else {
        writePersistedWorkout(null);
      }
    },
    [],
  );

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const flushSyncRef = useRef<() => Promise<boolean>>(async () => true);

  const scheduleRetry = useCallback(() => {
    clearRetryTimer();
    const delayMs = Math.min(30000, 3000 * 2 ** retryAttemptRef.current);
    retryAttemptRef.current = Math.min(retryAttemptRef.current + 1, 4);
    retryTimerRef.current = window.setTimeout(() => {
      if (navigator.onLine) {
        flushSyncRef.current().catch(() => {});
      }
    }, delayMs);
  }, [clearRetryTimer]);

  const flushSync = useCallback(async (): Promise<boolean> => {
    const active = sessionRef.current;
    if (!active) return true;

    const dirtyEntries = Object.entries(dirtyLogsRef.current);
    const deletedEntries = Object.entries(deletedLogsRef.current);
    const queuedFinish = pendingFinishRef.current;
    if (dirtyEntries.length === 0 && deletedEntries.length === 0 && !queuedFinish) {
      setSyncStatus(navigator.onLine ? 'synced' : 'offline');
      return true;
    }

    if (!navigator.onLine) {
      setSyncStatus('offline');
      return false;
    }

    if (syncInFlightRef.current) {
      return false;
    }

    syncInFlightRef.current = true;
    setSyncStatus('syncing');
    setLastError(null);

    try {
      // 1a. Flush any pending bonus-set deletions idempotently
      if (deletedEntries.length > 0) {
        for (const [key, item] of deletedEntries) {
          await api.deleteWorkoutLog(active.id, item.exercise_id, item.set_number);
          const remainingDeleted: Record<string, PendingDeleteItem> = {
            ...deletedLogsRef.current,
          };
          delete remainingDeleted[key];
          commitState(
            sessionRef.current,
            dirtyLogsRef.current,
            pendingFinishRef.current,
            remainingDeleted,
          );
        }
      }

      // 1b. Flush any dirty set logs idempotently
      const currentDirtyEntries = Object.entries(dirtyLogsRef.current);
      if (currentDirtyEntries.length > 0) {
        const snapshotKeys = currentDirtyEntries.map(([k]) => k);
        const snapshotItems = currentDirtyEntries.map(([, v]) => v);

        await api.upsertWorkoutLogs(active.id, snapshotItems);

        // Only remove keys whose values haven't changed while the request was in flight
        const remainingDirty: Record<string, ExerciseLogUpsertItem> = { ...dirtyLogsRef.current };
        snapshotKeys.forEach((key, idx) => {
          const currentItem = remainingDirty[key];
          const sentItem = snapshotItems[idx];
          if (
            currentItem &&
            currentItem.reps_done === sentItem.reps_done &&
            currentItem.weight_used === sentItem.weight_used &&
            currentItem.is_completed === sentItem.is_completed &&
            currentItem.completed_at === sentItem.completed_at
          ) {
            delete remainingDirty[key];
          }
        });

        commitState(
          sessionRef.current,
          remainingDirty,
          pendingFinishRef.current,
          deletedLogsRef.current,
        );
      }

      // 2. If there are still new dirty edits/deletions made while in-flight, flush again before finishing
      if (
        Object.keys(dirtyLogsRef.current).length > 0 ||
        Object.keys(deletedLogsRef.current).length > 0
      ) {
        syncInFlightRef.current = false;
        return flushSyncRef.current();
      }

      // 3. Flush queued finish if offline finish was requested
      if (pendingFinishRef.current && sessionRef.current) {
        const finishPayload = pendingFinishRef.current;
        const summary = await api.finishWorkout(sessionRef.current.id, {
          status: finishPayload.status,
          notes: finishPayload.notes,
        });
        commitState(null, {}, null);
        if (finishPayload.status === 'completed') {
          setLastCompletedSummary(summary);
        }
        onWorkoutFinishedRef.current?.();
      }

      retryAttemptRef.current = 0;
      clearRetryTimer();
      setSyncStatus(sessionRef.current ? 'synced' : 'idle');
      return true;
    } catch (err) {
      if (err instanceof CloudflareAuthExpiredError) {
        // Keep localStorage intact; auth banner prompts full-page reload cleanly
        setSyncStatus('pending');
        setLastError(err.message);
        return false;
      }

      // If session is already completed/deleted on server (409/404), reconcile cleanly
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
        if (pendingFinishRef.current) {
          commitState(null, {}, null);
          setSyncStatus('idle');
          onWorkoutFinishedRef.current?.();
          return true;
        }
        setSyncStatus('error');
        setLastError(err.detail);
        return false;
      }

      setSyncStatus(navigator.onLine ? 'pending' : 'offline');
      setLastError('Connection interrupted — changes saved locally and will sync automatically.');
      scheduleRetry();
      return false;
    } finally {
      syncInFlightRef.current = false;
    }
  }, [clearRetryTimer, commitState, scheduleRetry]);

  flushSyncRef.current = flushSync;

  const scheduleDebouncedSync = useCallback(
    (delayMs: number) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        flushSyncRef.current().catch(() => {});
      }, delayMs);
    },
    [],
  );

  // Reconcile localStorage state with backend active session on startup
  const refreshFromServer = useCallback(async () => {
    setIsHydrating(true);
    try {
      const serverSession = await api.getActiveWorkout();
      const localSession = sessionRef.current;
      const hasUnsyncedWork =
        Object.keys(dirtyLogsRef.current).length > 0 ||
        Object.keys(deletedLogsRef.current).length > 0 ||
        pendingFinishRef.current !== null;

      if (serverSession) {
        if (localSession && localSession.id === serverSession.id && hasUnsyncedWork) {
          // Preserve local optimistic edits & flush immediately
          await flushSyncRef.current();
        } else {
          commitState(serverSession, {}, null, {});
          setSyncStatus('synced');
        }
      } else {
        if (localSession && pendingFinishRef.current) {
          // Try flushing pending finish (idempotent if already completed)
          await flushSyncRef.current();
        } else if (localSession) {
          commitState(null, {}, null);
          setSyncStatus('idle');
        }
      }
    } catch (err) {
      if (err instanceof CloudflareAuthExpiredError) {
        setLastError(err.message);
      } else if (!navigator.onLine) {
        setSyncStatus('offline');
      }
      // Keep any localStorage session alive when offline!
    } finally {
      setIsHydrating(false);
    }
  }, [commitState]);

  useEffect(() => {
    refreshFromServer();
  }, [refreshFromServer]);

  // Listen to online/offline & tab visibility to auto-retry buffered gym logs
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      flushSyncRef.current().catch(() => {});
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus('offline');
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        flushSyncRef.current().catch(() => {});
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearRetryTimer();
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [clearRetryTimer]);

  const startWorkout = useCallback(
    async (trainingDayId: number): Promise<WorkoutSession> => {
      setLastError(null);
      setLastCompletedSummary(null);
      const created = await api.startWorkout(trainingDayId);
      commitState(created, {}, null, {});
      setSyncStatus('synced');
      return created;
    },
    [commitState],
  );

  const updateSet = useCallback(
    (
      exerciseId: number,
      setNumber: number,
      patch: {
        weight_used?: number | null;
        reps_done?: number | null;
        is_completed?: boolean;
      },
      options?: { immediate?: boolean },
    ) => {
      const current = sessionRef.current;
      if (!current) return;

      const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      let updatedLog: ExerciseLog | null = null;

      const nextLogs = current.logs.map((log) => {
        if (log.exercise_id === exerciseId && log.set_number === setNumber) {
          const nextCompleted =
            patch.is_completed !== undefined ? patch.is_completed : log.is_completed;
          const nextCompletedAt = nextCompleted ? (log.completed_at ?? nowIso) : null;
          updatedLog = {
            ...log,
            weight_used: patch.weight_used !== undefined ? patch.weight_used : log.weight_used,
            reps_done: patch.reps_done !== undefined ? patch.reps_done : log.reps_done,
            is_completed: nextCompleted,
            completed_at: nextCompletedAt,
          };
          return updatedLog;
        }
        return log;
      });

      if (!updatedLog) return;
      const finalLog: ExerciseLog = updatedLog;

      const nextSession: WorkoutSession = { ...current, logs: nextLogs };
      const key = logKey(exerciseId, setNumber);
      const nextDirty: Record<string, ExerciseLogUpsertItem> = {
        ...dirtyLogsRef.current,
        [key]: {
          exercise_id: exerciseId,
          set_number: setNumber,
          reps_done: finalLog.reps_done,
          weight_used: finalLog.weight_used,
          is_completed: finalLog.is_completed,
          completed_at: finalLog.completed_at,
        },
      };

      commitState(nextSession, nextDirty, pendingFinishRef.current);
      setSyncStatus(navigator.onLine ? 'pending' : 'offline');
      scheduleDebouncedSync(options?.immediate ? 50 : 400);
    },
    [commitState, scheduleDebouncedSync],
  );

  const toggleAllExerciseSets = useCallback(
    (exerciseId: number, completed: boolean) => {
      const current = sessionRef.current;
      if (!current) return;

      const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      const nextDirty: Record<string, ExerciseLogUpsertItem> = { ...dirtyLogsRef.current };

      const nextLogs = current.logs.map((log) => {
        if (log.exercise_id === exerciseId) {
          const nextCompletedAt = completed ? (log.completed_at ?? nowIso) : null;
          const updated: ExerciseLog = {
            ...log,
            is_completed: completed,
            completed_at: nextCompletedAt,
          };
          nextDirty[logKey(exerciseId, log.set_number)] = {
            exercise_id: exerciseId,
            set_number: log.set_number,
            reps_done: updated.reps_done,
            weight_used: updated.weight_used,
            is_completed: updated.is_completed,
            completed_at: updated.completed_at,
          };
          return updated;
        }
        return log;
      });

      commitState({ ...current, logs: nextLogs }, nextDirty, pendingFinishRef.current);
      setSyncStatus(navigator.onLine ? 'pending' : 'offline');
      scheduleDebouncedSync(50);
    },
    [commitState, scheduleDebouncedSync],
  );

  const addExtraSet = useCallback(
    (exerciseId: number) => {
      const current = sessionRef.current;
      if (!current) return;

      const existingSets = current.logs.filter((l) => l.exercise_id === exerciseId);
      const maxSetNum = existingSets.reduce((acc, item) => Math.max(acc, item.set_number), 0);
      const lastSet = existingSets[existingSets.length - 1];
      const meta = current.exercises.find((e) => e.exercise_id === exerciseId);
      const newSetNumber = maxSetNum + 1;

      const newLog: ExerciseLog = {
        id: -Date.now(),
        session_id: current.id,
        exercise_id: exerciseId,
        exercise_name_snapshot: lastSet?.exercise_name_snapshot ?? meta?.name ?? 'Exercise',
        set_number: newSetNumber,
        reps_done: lastSet?.reps_done ?? meta?.last_reps ?? 10,
        weight_used: lastSet?.weight_used ?? meta?.default_weight ?? null,
        is_completed: false,
        completed_at: null,
      };

      const nextLogs = [...current.logs, newLog];
      const key = logKey(exerciseId, newSetNumber);
      const nextDirty: Record<string, ExerciseLogUpsertItem> = {
        ...dirtyLogsRef.current,
        [key]: {
          exercise_id: exerciseId,
          set_number: newSetNumber,
          reps_done: newLog.reps_done,
          weight_used: newLog.weight_used,
          is_completed: false,
          completed_at: null,
        },
      };
      const nextDeleted: Record<string, PendingDeleteItem> = { ...deletedLogsRef.current };
      delete nextDeleted[key];

      commitState({ ...current, logs: nextLogs }, nextDirty, pendingFinishRef.current, nextDeleted);
      setSyncStatus(navigator.onLine ? 'pending' : 'offline');
      scheduleDebouncedSync(100);
    },
    [commitState, scheduleDebouncedSync],
  );

  const removeExtraSet = useCallback(
    (exerciseId: number, setNumber: number) => {
      const current = sessionRef.current;
      if (!current) return;

      const meta = current.exercises.find((e) => e.exercise_id === exerciseId);
      const minProtectedSets = meta?.target_sets ?? 1;
      if (setNumber <= minProtectedSets) return;

      const nextLogs = current.logs.filter(
        (l) => !(l.exercise_id === exerciseId && l.set_number === setNumber),
      );
      if (nextLogs.length === current.logs.length) return;

      const key = logKey(exerciseId, setNumber);
      const nextDirty: Record<string, ExerciseLogUpsertItem> = { ...dirtyLogsRef.current };
      delete nextDirty[key];

      const nextDeleted: Record<string, PendingDeleteItem> = {
        ...deletedLogsRef.current,
        [key]: { exercise_id: exerciseId, set_number: setNumber },
      };

      commitState({ ...current, logs: nextLogs }, nextDirty, pendingFinishRef.current, nextDeleted);
      setSyncStatus(navigator.onLine ? 'pending' : 'offline');
      scheduleDebouncedSync(50);
    },
    [commitState, scheduleDebouncedSync],
  );

  const finishWorkout = useCallback(
    async (
      finishStatus: 'completed' | 'abandoned',
      notes: string | null = null,
    ): Promise<{ summary: WorkoutSummary | null; queuedOffline: boolean }> => {
      const current = sessionRef.current;
      if (!current) return { summary: null, queuedOffline: false };

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      // First try flushing any unsynced set edits
      const logsSynced = await flushSyncRef.current();
      if (!logsSynced || !navigator.onLine) {
        // Queue finish safely in localStorage so zero workout data is lost
        commitState(current, dirtyLogsRef.current, { status: finishStatus, notes });
        setSyncStatus(navigator.onLine ? 'pending' : 'offline');
        scheduleRetry();
        return { summary: null, queuedOffline: true };
      }

      try {
        setSyncStatus('syncing');
        const summary = await api.finishWorkout(current.id, { status: finishStatus, notes });
        commitState(null, {}, null);
        setSyncStatus('idle');
        if (finishStatus === 'completed') {
          setLastCompletedSummary(summary);
        }
        onWorkoutFinishedRef.current?.();
        return { summary, queuedOffline: false };
      } catch (err) {
        if (err instanceof CloudflareAuthExpiredError) {
          commitState(current, dirtyLogsRef.current, { status: finishStatus, notes });
          setSyncStatus('pending');
          setLastError(err.message);
          return { summary: null, queuedOffline: true };
        }
        // Network error — queue finish in localStorage
        commitState(current, dirtyLogsRef.current, { status: finishStatus, notes });
        setSyncStatus(navigator.onLine ? 'pending' : 'offline');
        scheduleRetry();
        return { summary: null, queuedOffline: true };
      }
    },
    [commitState, scheduleRetry],
  );

  const retrySyncNow = useCallback(async () => {
    await flushSyncRef.current();
  }, []);

  const clearSummary = useCallback(() => setLastCompletedSummary(null), []);

  const pendingCount =
    Object.keys(dirtyLogs).length +
    Object.keys(deletedLogs).length +
    (pendingFinish ? 1 : 0);

  return {
    session,
    isHydrating,
    isOnline,
    syncStatus,
    pendingCount,
    lastError,
    lastCompletedSummary,
    pendingFinishStatus: pendingFinish?.status ?? null,
    clearSummary,
    refreshFromServer,
    startWorkout,
    updateSet,
    toggleAllExerciseSets,
    addExtraSet,
    removeExtraSet,
    finishWorkout,
    retrySyncNow,
  };
}
