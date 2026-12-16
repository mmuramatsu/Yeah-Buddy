import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  Calendar,
  Clock,
  Dumbbell,
  Flame,
  History,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { api } from '../../api/client';
import type { ExerciseProgressPoint, StatsSummary } from '../../api/types';

type ChartMetric = 'max_weight' | 'total_volume' | 'total_reps';

interface StatsViewProps {
  refreshSignal: number;
}

const METRIC_CONFIG: Record<
  ChartMetric,
  { label: string; unit: string; color: string; gradientId: string }
> = {
  max_weight: {
    label: 'Max Weight',
    unit: 'kg',
    color: '#f59e0b',
    gradientId: 'gradWeight',
  },
  total_volume: {
    label: 'Total Volume',
    unit: 'kg',
    color: '#10b981',
    gradientId: 'gradVolume',
  },
  total_reps: {
    label: 'Total Reps',
    unit: 'reps',
    color: '#38bdf8',
    gradientId: 'gradReps',
  },
};

function formatShortDate(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function buildAdherenceGrid(workoutDates: StatsSummary['workout_dates']) {
  const lookup = new Map(workoutDates.map((w) => [w.date, w]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Align end of grid to the Sunday of the current week so columns are Mon..Sun (12 weeks)
  const dayOfWeekMon0 = (today.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const currentMonday = new Date(today);
  currentMonday.setDate(today.getDate() - dayOfWeekMon0);

  const weeksCount = 12;
  const startMonday = new Date(currentMonday);
  startMonday.setDate(currentMonday.getDate() - (weeksCount - 1) * 7);

  const weeks: Array<
    Array<{
      iso: string;
      count: number;
      dayNames: string[];
      isFuture: boolean;
      isToday: boolean;
    }>
  > = [];

  for (let w = 0; w < weeksCount; w++) {
    const col = [];
    for (let d = 0; d < 7; d++) {
      const cellDate = new Date(startMonday);
      cellDate.setDate(startMonday.getDate() + w * 7 + d);
      const y = cellDate.getFullYear();
      const m = String(cellDate.getMonth() + 1).padStart(2, '0');
      const day = String(cellDate.getDate()).padStart(2, '0');
      const iso = `${y}-${m}-${day}`;
      const entry = lookup.get(iso);
      col.push({
        iso,
        count: entry?.count ?? 0,
        dayNames: entry?.day_names ?? [],
        isFuture: cellDate > today,
        isToday: cellDate.getTime() === today.getTime(),
      });
    }
    weeks.push(col);
  }
  return weeks;
}

export function StatsView({ refreshSignal }: StatsViewProps) {
  const [summary, setSummary] = useState<StatsSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedExerciseId, setSelectedExerciseId] = useState<number | null>(null);
  const [progression, setProgression] = useState<ExerciseProgressPoint[]>([]);
  const [loadingProg, setLoadingProg] = useState<boolean>(false);
  const [metric, setMetric] = useState<ChartMetric>('max_weight');

  const fetchSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getStatsSummary();
      setSummary(data);
      setSelectedExerciseId((prev) => {
        if (prev !== null && data.exercises.some((e) => e.id === prev)) {
          return prev;
        }
        const withHistory = data.exercises.find((e) => e.sessions_count > 0);
        return withHistory?.id ?? data.exercises[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load statistics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSummary();
  }, [fetchSummary, refreshSignal]);

  useEffect(() => {
    if (selectedExerciseId === null) {
      setProgression([]);
      return;
    }
    let cancelled = false;
    setLoadingProg(true);
    api
      .getExerciseProgression(selectedExerciseId)
      .then((pts) => {
        if (!cancelled) setProgression(pts);
      })
      .catch(() => {
        if (!cancelled) setProgression([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingProg(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedExerciseId, refreshSignal]);

  const adherenceWeeks = useMemo(
    () => (summary ? buildAdherenceGrid(summary.workout_dates) : []),
    [summary],
  );

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div className="h-24 animate-pulse rounded-2xl bg-slate-200 dark:bg-obsidian-800" />
          <div className="h-24 animate-pulse rounded-2xl bg-slate-200 dark:bg-obsidian-800" />
          <div className="h-24 animate-pulse rounded-2xl bg-slate-200 dark:bg-obsidian-800" />
        </div>
        <div className="h-64 animate-pulse rounded-2xl bg-slate-200 dark:bg-obsidian-800" />
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="rounded-3xl border border-rose-500/30 bg-rose-500/10 p-6 text-center">
        <p className="text-sm font-medium text-rose-700 dark:text-rose-200">
          {error || 'Could not load statistics.'}
        </p>
        <button
          type="button"
          onClick={fetchSummary}
          className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950"
        >
          <RefreshCw className="h-4 w-4" />
          Retry
        </button>
      </div>
    );
  }

  const maxAvgDuration = Math.max(
    1,
    ...summary.avg_duration_by_day.map((d) => d.avg_minutes),
  );
  const activeMetricCfg = METRIC_CONFIG[metric];
  const chartData = progression.map((pt) => ({
    ...pt,
    shortDate: formatShortDate(pt.date),
  }));

  return (
    <div className="space-y-5 pb-16">
      {/* KPI Cards */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-obsidian-700 dark:bg-obsidian-850 sm:p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <Dumbbell className="h-3.5 w-3.5 text-amber-500" />
            <span className="truncate">Sessions</span>
          </div>
          <p className="mt-1.5 text-2xl font-extrabold text-slate-900 tabular-nums dark:text-white sm:text-3xl">
            {summary.total_sessions}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">All-time</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-obsidian-700 dark:bg-obsidian-850 sm:p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <Activity className="h-3.5 w-3.5 text-emerald-500" />
            <span className="truncate">This Week</span>
          </div>
          <p className="mt-1.5 text-2xl font-extrabold text-slate-900 tabular-nums dark:text-white sm:text-3xl">
            {summary.sessions_this_week}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Mon – Sun</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-obsidian-700 dark:bg-obsidian-850 sm:p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <Flame className="h-3.5 w-3.5 text-orange-500" />
            <span className="truncate">Streak</span>
          </div>
          <p className="mt-1.5 text-2xl font-extrabold text-slate-900 tabular-nums dark:text-white sm:text-3xl">
            {summary.current_streak_weeks}
            <span className="ml-0.5 text-sm font-semibold text-slate-400">w</span>
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Consecutive</p>
        </div>
      </div>

      {/* Adherence Calendar Heatmap (Last 12 Weeks) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-obsidian-700 dark:bg-obsidian-850 sm:p-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-amber-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Adherence (Last 12 Weeks)
            </h3>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Rest</span>
            <span className="h-3 w-3 rounded-[3px] bg-slate-200 dark:bg-obsidian-800" />
            <span className="h-3 w-3 rounded-[3px] bg-emerald-500/80" />
            <span className="h-3 w-3 rounded-[3px] bg-amber-400" />
            <span>2+</span>
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <div className="flex items-start gap-2">
            <div className="grid grid-rows-7 gap-1.5 pt-0.5 text-[10px] font-medium text-slate-400">
              <span>M</span>
              <span>T</span>
              <span>W</span>
              <span>T</span>
              <span>F</span>
              <span>S</span>
              <span>S</span>
            </div>
            <div className="grid flex-1 grid-cols-12 gap-1.5">
              {adherenceWeeks.map((week, wIdx) => (
                <div key={wIdx} className="grid grid-rows-7 gap-1.5">
                  {week.map((cell) => {
                    const colorClass = cell.isFuture
                      ? 'bg-transparent border border-dashed border-slate-200/70 dark:border-obsidian-800'
                      : cell.count >= 2
                        ? 'bg-amber-400 shadow-sm shadow-amber-400/30'
                        : cell.count === 1
                          ? 'bg-emerald-500 shadow-sm shadow-emerald-500/25'
                          : 'bg-slate-200/80 dark:bg-obsidian-800';

                    const title = cell.count
                      ? `${cell.iso}: ${cell.dayNames.join(', ')}`
                      : `${cell.iso}: Rest day`;

                    return (
                      <div
                        key={cell.iso}
                        title={title}
                        className={`aspect-square w-full min-w-[14px] max-w-[26px] rounded-[4px] transition-transform hover:scale-110 ${colorClass} ${
                          cell.isToday ? 'ring-2 ring-amber-500 ring-offset-1 dark:ring-offset-obsidian-850' : ''
                        }`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Exercise Progression Chart */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-obsidian-700 dark:bg-obsidian-850 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-amber-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Exercise Progression
            </h3>
          </div>

          {summary.exercises.length > 0 && (
            <select
              aria-label="Select exercise for progression chart"
              value={selectedExerciseId ?? ''}
              onChange={(e) => setSelectedExerciseId(Number(e.target.value))}
              className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-900 dark:text-white sm:max-w-xs"
            >
              {summary.exercises.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.name} ({ex.day_name}
                  {ex.is_archived ? ' · Archived' : ''}) — {ex.sessions_count}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Metric Toggle */}
        <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-obsidian-900">
          {(Object.keys(METRIC_CONFIG) as ChartMetric[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMetric(m)}
              className={`min-h-[38px] rounded-lg px-2 text-xs font-semibold transition-all ${
                metric === m
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-obsidian-800 dark:text-amber-300'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {METRIC_CONFIG[m].label}
            </button>
          ))}
        </div>

        <div className="mt-4">
          {loadingProg ? (
            <div className="h-56 animate-pulse rounded-xl bg-slate-100 dark:bg-obsidian-900" />
          ) : chartData.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 px-4 text-center text-sm text-slate-500 dark:border-obsidian-700 dark:text-slate-400">
              <TrendingUp className="mb-2 h-6 w-6 text-slate-400" />
              <p>Complete a workout with this exercise to see progression over time.</p>
            </div>
          ) : (
            <>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id={activeMetricCfg.gradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={activeMetricCfg.color} stopOpacity={0.35} />
                        <stop offset="95%" stopColor={activeMetricCfg.color} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
                    <XAxis
                      dataKey="shortDate"
                      tick={{ fontSize: 11, fill: '#94a3b8' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#94a3b8' }}
                      tickLine={false}
                      axisLine={false}
                      width={46}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#101726',
                        borderColor: '#212d45',
                        borderRadius: '12px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                      formatter={(value: number) => [
                        `${value.toLocaleString()} ${activeMetricCfg.unit}`,
                        activeMetricCfg.label,
                      ]}
                      labelFormatter={(_label, payload) => {
                        const pt = payload?.[0]?.payload as ExerciseProgressPoint | undefined;
                        return pt ? `${pt.date} (${pt.sets_completed} sets)` : '';
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey={metric}
                      stroke={activeMetricCfg.color}
                      strokeWidth={2.5}
                      fill={`url(#${activeMetricCfg.gradientId})`}
                      dot={{ r: 4, fill: activeMetricCfg.color, strokeWidth: 0 }}
                      activeDot={{ r: 6 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Compact Rep & Weight History Table */}
              <div className="mt-4 max-h-56 overflow-y-auto rounded-xl border border-slate-100 dark:border-obsidian-700/80">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-obsidian-900 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Sets (kg × reps)</th>
                      <th className="px-3 py-2 text-right">Max</th>
                      <th className="px-3 py-2 text-right">Volume</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700/60">
                    {[...progression].reverse().map((pt) => (
                      <tr key={pt.session_id} className="text-slate-700 dark:text-slate-300">
                        <td className="whitespace-nowrap px-3 py-2 font-medium tabular-nums">
                          {formatShortDate(pt.date)}
                        </td>
                        <td className="px-3 py-2 tabular-nums">
                          {pt.sets
                            .map(
                              (s) =>
                                `${s.weight_used !== null ? s.weight_used : 'BW'}×${s.reps_done ?? 0}`,
                            )
                            .join(', ')}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-amber-600 tabular-nums dark:text-amber-300">
                          {pt.max_weight} kg
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                          {pt.total_volume.toLocaleString()} kg
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Average Duration per Training Day */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-obsidian-700 dark:bg-obsidian-850 sm:p-5">
        <div className="mb-3 flex items-center gap-2">
          <Clock className="h-4 w-4 text-amber-500" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Average Duration by Training Day
          </h3>
        </div>

        {summary.avg_duration_by_day.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No completed sessions recorded yet.
          </p>
        ) : (
          <div className="space-y-3">
            {summary.avg_duration_by_day.map((item) => {
              const barPct = Math.max(8, Math.round((item.avg_minutes / maxAvgDuration) * 100));
              return (
                <div key={item.day_name}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {item.day_name}
                    </span>
                    <span className="text-slate-500 tabular-nums dark:text-slate-400">
                      <strong className="text-slate-900 dark:text-white">
                        {item.avg_minutes} min
                      </strong>{' '}
                      · {item.count} {item.count === 1 ? 'session' : 'sessions'}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-obsidian-900">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-amber-500 to-orange-500"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Completed Sessions */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-obsidian-700 dark:bg-obsidian-850 sm:p-5">
        <div className="mb-3 flex items-center gap-2">
          <History className="h-4 w-4 text-amber-500" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Recent Sessions
          </h3>
        </div>

        {summary.recent_sessions.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Complete your first workout to populate your training log.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-obsidian-700/70">
            {summary.recent_sessions.map((sess) => (
              <div
                key={sess.id}
                className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900 dark:text-white">
                    {sess.day_name}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    {formatShortDate(sess.date)} · {sess.duration_minutes} min ·{' '}
                    {sess.total_volume.toLocaleString()} kg vol
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums ${
                    sess.completion_rate >= 90
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : sess.completion_rate >= 60
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-slate-200 text-slate-700 dark:bg-obsidian-800 dark:text-slate-300'
                  }`}
                >
                  {sess.completed_sets}/{sess.total_sets} ({sess.completion_rate}%)
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
