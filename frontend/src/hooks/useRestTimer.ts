import { useCallback, useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'yeahbuddy:rest_timer_v1';

interface PersistedRestTimer {
  endTimeMs: number;
  initialSeconds: number;
  exerciseName: string;
  muted: boolean;
  autoStart: boolean;
}

export interface RestTimerController {
  isActive: boolean;
  isFinished: boolean;
  remainingSeconds: number;
  initialSeconds: number;
  exerciseName: string;
  progress: number;
  muted: boolean;
  autoStart: boolean;
  start: (seconds: number, exerciseName: string) => void;
  adjust: (deltaSeconds: number) => void;
  skip: () => void;
  toggleMute: () => void;
  toggleAutoStart: () => void;
}

function playBeepCue() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const scheduleTone = (freq: number, startOffset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.22, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    scheduleTone(784, 0, 0.16); // G5
    scheduleTone(1046.5, 0.2, 0.28); // C6

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 700);
  } catch {
    // Web Audio not available or blocked
  }
}

function triggerHapticCue() {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([160, 80, 160]);
    }
  } catch {
    // Vibration not supported
  }
}

function loadPersisted(): PersistedRestTimer | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedRestTimer>;
    return {
      endTimeMs: typeof parsed.endTimeMs === 'number' ? parsed.endTimeMs : 0,
      initialSeconds: typeof parsed.initialSeconds === 'number' ? parsed.initialSeconds : 90,
      exerciseName: typeof parsed.exerciseName === 'string' ? parsed.exerciseName : '',
      muted: Boolean(parsed.muted),
      autoStart: parsed.autoStart !== undefined ? Boolean(parsed.autoStart) : true,
    };
  } catch {
    return null;
  }
}

export function useRestTimer(): RestTimerController {
  const initial = loadPersisted();
  const [endTimeMs, setEndTimeMs] = useState<number>(() => {
    if (initial && initial.endTimeMs > Date.now()) {
      return initial.endTimeMs;
    }
    return 0;
  });
  const [initialSeconds, setInitialSeconds] = useState<number>(initial?.initialSeconds ?? 90);
  const [exerciseName, setExerciseName] = useState<string>(initial?.exerciseName ?? '');
  const [muted, setMuted] = useState<boolean>(initial?.muted ?? false);
  const [autoStart, setAutoStart] = useState<boolean>(initial?.autoStart ?? true);
  const [isFinished, setIsFinished] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const finishTimeoutRef = useRef<number | null>(null);
  const alertedForEndRef = useRef<number>(0);

  const persist = useCallback(
    (next: PersistedRestTimer) => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
    },
    [],
  );

  useEffect(() => {
    persist({ endTimeMs, initialSeconds, exerciseName, muted, autoStart });
  }, [endTimeMs, initialSeconds, exerciseName, muted, autoStart, persist]);

  const isRunning = endTimeMs > 0 && endTimeMs > nowMs;
  const remainingSeconds = endTimeMs > 0 ? Math.max(0, Math.ceil((endTimeMs - nowMs) / 1000)) : 0;

  useEffect(() => {
    if (endTimeMs <= 0) return;

    const tick = () => {
      const current = Date.now();
      setNowMs(current);
      if (current >= endTimeMs && alertedForEndRef.current !== endTimeMs) {
        alertedForEndRef.current = endTimeMs;
        setEndTimeMs(0);
        setIsFinished(true);
        if (!muted) {
          playBeepCue();
        }
        triggerHapticCue();

        if (finishTimeoutRef.current !== null) {
          window.clearTimeout(finishTimeoutRef.current);
        }
        finishTimeoutRef.current = window.setTimeout(() => {
          setIsFinished(false);
        }, 4500);
      }
    };

    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [endTimeMs, muted]);

  useEffect(() => {
    return () => {
      if (finishTimeoutRef.current !== null) {
        window.clearTimeout(finishTimeoutRef.current);
      }
    };
  }, []);

  const start = useCallback((seconds: number, name: string) => {
    if (seconds <= 0) return;
    if (finishTimeoutRef.current !== null) {
      window.clearTimeout(finishTimeoutRef.current);
      finishTimeoutRef.current = null;
    }
    const target = Date.now() + seconds * 1000;
    alertedForEndRef.current = 0;
    setIsFinished(false);
    setInitialSeconds(seconds);
    setExerciseName(name);
    setNowMs(Date.now());
    setEndTimeMs(target);
  }, []);

  const adjust = useCallback((deltaSeconds: number) => {
    setEndTimeMs((prev) => {
      if (prev <= 0) return 0;
      const now = Date.now();
      const updated = prev + deltaSeconds * 1000;
      if (updated <= now + 500) {
        alertedForEndRef.current = prev;
        setIsFinished(false);
        return 0;
      }
      const newRem = Math.ceil((updated - now) / 1000);
      setInitialSeconds((curInit) => Math.max(curInit, newRem));
      return updated;
    });
  }, []);

  const skip = useCallback(() => {
    if (finishTimeoutRef.current !== null) {
      window.clearTimeout(finishTimeoutRef.current);
      finishTimeoutRef.current = null;
    }
    setEndTimeMs(0);
    setIsFinished(false);
  }, []);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  const toggleAutoStart = useCallback(() => setAutoStart((a) => !a), []);

  const isActive = isRunning || isFinished;
  const progress =
    isFinished
      ? 100
      : initialSeconds > 0 && isRunning
        ? Math.min(100, Math.max(0, ((initialSeconds - remainingSeconds) / initialSeconds) * 100))
        : 0;

  return {
    isActive,
    isFinished,
    remainingSeconds,
    initialSeconds,
    exerciseName,
    progress,
    muted,
    autoStart,
    start,
    adjust,
    skip,
    toggleMute,
    toggleAutoStart,
  };
}
