import type {
  Exercise,
  ExerciseCreatePayload,
  ExerciseLogBatchResponse,
  ExerciseLogUpsertItem,
  ExerciseProgressPoint,
  ExerciseUpdatePayload,
  HealthResponse,
  NextWorkoutResponse,
  RoutineImportPayload,
  RoutineImportResponse,
  StatsSummary,
  TrainingDay,
  WorkoutSession,
  WorkoutSummary,
} from './types';

export class CloudflareAuthExpiredError extends Error {
  constructor(message = 'Your authentication session expired. Reload to sign in again.') {
    super(message);
    this.name = 'CloudflareAuthExpiredError';
  }
}

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

type AuthExpiredListener = () => void;
const authExpiredListeners = new Set<AuthExpiredListener>();

export function subscribeAuthExpired(listener: AuthExpiredListener): () => void {
  authExpiredListeners.add(listener);
  return () => {
    authExpiredListeners.delete(listener);
  };
}

function notifyAuthExpired(): void {
  for (const listener of authExpiredListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function detectCloudflareAuthRedirect(res: Response): boolean {
  // Opaque redirect caused by redirect: 'manual' when Cloudflare Access redirects /api/* to login
  if (res.type === 'opaqueredirect' || res.status === 0) {
    return true;
  }
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location') || '';
    if (
      location.includes('cloudflareaccess.com') ||
      location.includes('/cdn-cgi/access')
    ) {
      return true;
    }
    return true;
  }
  if (
    res.redirected &&
    (res.url.includes('cloudflareaccess.com') || res.url.includes('/cdn-cgi/access'))
  ) {
    return true;
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  // FR-15: Detect HTML responses on /api/* endpoints (typical Cloudflare Access challenge/login page)
  if (contentType.includes('text/html')) {
    return true;
  }
  return false;
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('Accept', 'application/json');

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
    // Crucial for FR-15: prevents cross-origin redirect to cloudflareaccess.com turning into opaque CORS error
    redirect: 'manual',
  });

  if (detectCloudflareAuthRedirect(response)) {
    notifyAuthExpired();
    throw new CloudflareAuthExpiredError();
  }

  if (!response.ok) {
    let detail = `Request failed with status ${response.status}`;
    try {
      const errBody = await response.json();
      if (typeof errBody?.detail === 'string') {
        detail = errBody.detail;
      } else if (Array.isArray(errBody?.detail)) {
        detail = errBody.detail.map((e: { msg?: string }) => e.msg || JSON.stringify(e)).join(', ');
      }
    } catch {
      // fallback to status message
    }
    throw new ApiError(response.status, detail);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const api = {
  getHealth: () => apiRequest<HealthResponse>('/api/health'),

  // Training Days
  listDays: (includeArchived = false) =>
    apiRequest<TrainingDay[]>(`/api/days?include_archived=${includeArchived ? 'true' : 'false'}`),

  createDay: (payload: { name: string; sort_order?: number }) =>
    apiRequest<TrainingDay>('/api/days', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDay: (dayId: number, payload: { name?: string; sort_order?: number; is_active?: boolean }) =>
    apiRequest<TrainingDay>(`/api/days/${dayId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  reorderDays: (orderedIds: number[]) =>
    apiRequest<TrainingDay[]>('/api/days/reorder', {
      method: 'PUT',
      body: JSON.stringify({ ordered_ids: orderedIds }),
    }),

  // Exercises
  createExercise: (dayId: number, payload: ExerciseCreatePayload) =>
    apiRequest<Exercise>(`/api/days/${dayId}/exercises`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateExercise: (exerciseId: number, payload: ExerciseUpdatePayload) =>
    apiRequest<Exercise>(`/api/exercises/${exerciseId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  reorderExercises: (dayId: number, orderedIds: number[]) =>
    apiRequest<Exercise[]>(`/api/days/${dayId}/exercises/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ ordered_ids: orderedIds }),
    }),

  // Workouts
  getActiveWorkout: () => apiRequest<WorkoutSession | null>('/api/workouts/active'),

  getNextWorkout: () => apiRequest<NextWorkoutResponse>('/api/workouts/next'),

  startWorkout: (trainingDayId: number) =>
    apiRequest<WorkoutSession>('/api/workouts/start', {
      method: 'POST',
      body: JSON.stringify({ training_day_id: trainingDayId }),
    }),

  upsertWorkoutLogs: (sessionId: number, logs: ExerciseLogUpsertItem[]) =>
    apiRequest<ExerciseLogBatchResponse>(`/api/workouts/${sessionId}/logs`, {
      method: 'PATCH',
      body: JSON.stringify({ logs }),
    }),

  deleteWorkoutLog: (sessionId: number, exerciseId: number, setNumber: number) =>
    apiRequest<ExerciseLogBatchResponse>(
      `/api/workouts/${sessionId}/logs/${exerciseId}/${setNumber}`,
      { method: 'DELETE' },
    ),

  finishWorkout: (
    sessionId: number,
    payload: { status: 'completed' | 'abandoned'; notes?: string | null },
  ) =>
    apiRequest<WorkoutSummary>(`/api/workouts/${sessionId}/finish`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Stats
  getStatsSummary: () => apiRequest<StatsSummary>('/api/stats/summary'),

  getExerciseProgression: (exerciseId: number) =>
    apiRequest<ExerciseProgressPoint[]>(`/api/stats/exercises/${exerciseId}`),

  // Admin Routine Import
  importRoutines: (payload: RoutineImportPayload) =>
    apiRequest<RoutineImportResponse>('/api/admin/import/routines', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Admin Exports
  async downloadExport(kind: 'json' | 'sqlite'): Promise<string> {
    const url = kind === 'json' ? '/api/admin/export/json' : '/api/admin/export/sqlite';
    const response = await fetch(url, {
      credentials: 'same-origin',
      redirect: 'manual',
    });

    if (detectCloudflareAuthRedirect(response)) {
      notifyAuthExpired();
      throw new CloudflareAuthExpiredError();
    }

    if (!response.ok) {
      throw new ApiError(response.status, `Export failed with status ${response.status}`);
    }

    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/i);
    const today = new Date().toISOString().slice(0, 10);
    const filename =
      match?.[1] || (kind === 'json' ? `yeah-buddy-export-${today}.json` : `gym-backup-${today}.db`);

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
    return filename;
  },
};
