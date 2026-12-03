import type { ModelStats, UsageOverview } from './store.ts';

/** One ai_usage_logs row as read for the statistics. */
export interface UsageStatRow {
  user_id: string;
  feature: string;
  model_id: string | null;
  status: string;
  input_tokens: number | null;
  output_tokens: number | null;
  duration_ms?: number | null;
  created_at: string;
}

const DAY = 86_400_000;

/**
 * Whether a log row counts against the learner's daily and per-minute limits. Mirrors the SQL rule in
 * `ai_reserve` (migration 20261203000002): every request that is in flight or reached a provider counts,
 * including output that failed validation and provider failures (the provider may still have spent
 * tokens). A failure before any model was tried (no route, no usable model) has no model and is free.
 */
export function countsAgainstQuota(status: string, modelId: string | null | undefined): boolean {
  if (status === 'reserved' || status === 'ok' || status === 'error') return true;
  return (status === 'invalid' || status === 'unavailable') && Boolean(modelId);
}
/** Statuses ai_reserve reads; countsAgainstQuota decides per row. */
export const QUOTA_STATUSES = ['reserved', 'ok', 'error', 'invalid', 'unavailable'] as const;
/** Rate-limited and cached answers never reached a model: they are not "requests" in the figures. */
const counted = (status: string) => status !== 'rate_limited' && status !== 'cache_hit';
const isError = (status: string) => counted(status) && status !== 'ok' && status !== 'reserved';

/** Pure aggregation behind the admin overview (rows: the last 30 days, newest first, already capped). */
export function aggregateUsage(rows: UsageStatRow[], now: Date, truncated: boolean): Omit<UsageOverview, 'totalUsers'> {
  const since7 = now.getTime() - 7 * DAY;
  const since24 = now.getTime() - DAY;
  const days = new Map<string, { requests: number; errors: number }>();
  for (let i = 29; i >= 0; i -= 1) days.set(new Date(now.getTime() - i * DAY).toISOString().slice(0, 10), { requests: 0, errors: 0 });
  const out: Omit<UsageOverview, 'totalUsers'> = {
    activeUsers7d: 0,
    requests24h: 0,
    requests7d: 0,
    byStatus24h: {},
    byModel7d: {},
    byFeature7d: {},
    truncated,
    daily30d: [],
    errorRate7d: 0,
    inputTokens7d: 0,
    outputTokens7d: 0,
    generatedAt: now.toISOString(),
  };
  const active = new Set<string>();
  let failed7 = 0;
  for (const r of rows) {
    const at = new Date(r.created_at).getTime();
    const day = days.get(r.created_at.slice(0, 10));
    if (day && counted(r.status)) {
      day.requests += 1;
      if (isError(r.status)) day.errors += 1;
    }
    if (at < since7) continue;
    active.add(r.user_id);
    if (counted(r.status)) out.requests7d += 1;
    if (isError(r.status)) failed7 += 1;
    out.byFeature7d[r.feature] = (out.byFeature7d[r.feature] ?? 0) + 1;
    out.inputTokens7d += r.input_tokens ?? 0;
    out.outputTokens7d += r.output_tokens ?? 0;
    if (r.model_id) {
      const m = (out.byModel7d[r.model_id] ??= { requests: 0, inputTokens: 0, outputTokens: 0 });
      m.requests += 1;
      m.inputTokens += r.input_tokens ?? 0;
      m.outputTokens += r.output_tokens ?? 0;
    }
    if (at >= since24) {
      out.byStatus24h[r.status] = (out.byStatus24h[r.status] ?? 0) + 1;
      if (counted(r.status)) out.requests24h += 1;
    }
  }
  out.daily30d = [...days.entries()].map(([date, v]) => ({ date, ...v }));
  out.errorRate7d = out.requests7d ? failed7 / out.requests7d : 0;
  out.activeUsers7d = active.size;
  return out;
}

/** Per model: requests, failures (anything but 'ok') and mean latency over the given rows. */
export function aggregateModelStats(rows: Pick<UsageStatRow, 'model_id' | 'status' | 'duration_ms'>[]): Record<string, ModelStats> {
  const acc: Record<string, { requests: number; failures: number; total: number; timed: number }> = {};
  for (const r of rows) {
    if (!r.model_id) continue;
    const a = (acc[r.model_id] ??= { requests: 0, failures: 0, total: 0, timed: 0 });
    a.requests += 1;
    if (r.status !== 'ok') a.failures += 1;
    if (typeof r.duration_ms === 'number') {
      a.total += r.duration_ms;
      a.timed += 1;
    }
  }
  const out: Record<string, ModelStats> = {};
  for (const [id, a] of Object.entries(acc)) out[id] = { requests: a.requests, failures: a.failures, avgDurationMs: a.timed ? Math.round(a.total / a.timed) : null };
  return out;
}
