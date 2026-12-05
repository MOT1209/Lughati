/** Model availability: the admin "check now" button and the hourly scheduled call. */
import type { ProviderConfig } from './provider.ts';
import { anyProviderConfigured, effectiveLimits, providerConfigFor } from './providers.ts';
import { fail, reply, type Reply } from './http.ts';
import type { Deps } from './handler.ts';

/**
 * Marks every registry model 'ok' when its provider lists it and 'down' when it does not. Availability
 * only: it never makes a model free or verified, and it spends no tokens (one GET of each provider's
 * model list). Models whose provider is off or has no key are left as they are and reported.
 * Used by the admin "check now" button and by the hourly scheduled call (see handleHealthCheck).
 */
export async function checkModelHealth(deps: Deps): Promise<Reply> {
  const { store, env } = deps;
  const providers = await store.listProviders();
  if (!anyProviderConfigured(providers, env)) return fail(503, 'ai_not_configured');
  const limits = effectiveLimits(env, await store.getAiSettings());
  const now = deps.now().toISOString();
  const models = await store.listModels();
  const listedAll = new Set<string>();
  const down: string[] = [];
  const unreachable: string[] = [];
  const notConfigured: string[] = [];
  let checked = 0;
  for (const providerId of [...new Set(models.map((m) => m.provider))]) {
    const cfg = await providerConfigFor(providerId, providers, store, env, limits.timeoutMs);
    if (!cfg) {
      notConfigured.push(providerId);
      continue;
    }
    const listed = await listProviderModels(deps, cfg);
    if (!listed) {
      unreachable.push(providerId);
      continue;
    }
    checked += 1;
    listed.forEach((id) => listedAll.add(id));
    for (const m of models.filter((x) => x.provider === providerId)) {
      const present = listed.has(m.modelId);
      if (!present) down.push(m.id);
      await store.updateModelHealth(m.id, { healthStatus: present ? 'ok' : 'down', consecutiveFailures: present ? 0 : m.consecutiveFailures + 1, healthCheckedAt: now });
    }
  }
  if (checked === 0 && unreachable.length > 0) return fail(502, 'provider_unreachable', { unreachable });
  return reply(200, { listed: [...listedAll].slice(0, 200), down, unreachable, notConfigured });
}

/**
 * Entry point of the hourly pg_cron call: authorised by a shared token (HEALTH_CHECK_TOKEN, also kept
 * in Vault), not by a user. Compared in constant time; an unset token disables the endpoint.
 */
export async function handleHealthCheck(token: string | null, expected: string | null, deps: Deps): Promise<Reply> {
  if (!expected || expected.length < 16 || !token || !sameText(token, expected)) return fail(403, 'forbidden');
  return checkModelHealth(deps);
}
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** One GET of a provider's model list (no tokens spent). Null when the provider cannot be reached. */
export async function listProviderModels(deps: Deps, cfg: ProviderConfig): Promise<Set<string> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  try {
    const url = cfg.modelsUrl || `${cfg.baseUrl.replace(/\/+$/, '')}/models`;
    const res = await deps.fetch(url, { method: 'GET', redirect: 'error', headers: { Authorization: `Bearer ${cfg.apiKey}` }, body: '', signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { data?: { id?: unknown }[] };
    return new Set((data.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string'));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
