import type { ProviderConfig } from './provider.ts';
import { LEGACY_PROVIDER, type AiSettings, type ProviderRecord } from './types.ts';

/** Environment values the gateway falls back to (see index.ts). */
export interface EnvProvider {
  baseUrl: string | null;
  modelsUrl?: string | null;
  apiKey: string | null;
}

export interface KeySource {
  /** The key, only while the provider's URLs are still these (a key never follows a changed URL). */
  getProviderKey(id: string, baseUrl: string, modelsUrl: string | null): Promise<string | null>;
}

/**
 * The connection for a provider id, or null when it cannot be used right now (unknown, switched off,
 * or without a key). A provider row always wins; the legacy id falls back to the environment secrets
 * so models registered before providers existed keep working until the owner adds that provider.
 */
export async function providerConfigFor(
  id: string,
  providers: ProviderRecord[],
  keys: KeySource,
  env: EnvProvider,
  timeoutMs: number,
): Promise<ProviderConfig | null> {
  const row = providers.find((p) => p.id === id);
  const envFallback = id === LEGACY_PROVIDER && env.apiKey && env.baseUrl;
  if (row && !(envFallback && row.enabled && !row.hasKey)) {
    if (!row.enabled || !row.hasKey) return null;
    const apiKey = await keys.getProviderKey(id, row.baseUrl, row.modelsUrl);
    if (!apiKey) return null;
    return { baseUrl: row.baseUrl, modelsUrl: row.modelsUrl, apiKey, timeoutMs: row.timeoutMs ?? timeoutMs };
  }
  // The legacy id runs on the function secrets until its row has a key of its own (a row saved
  // without a key, or whose key was cleared, does not cut those models off; switching it off does).
  if (envFallback) {
    return { baseUrl: env.baseUrl!, modelsUrl: env.modelsUrl ?? null, apiKey: env.apiKey!, timeoutMs: row?.timeoutMs ?? timeoutMs };
  }
  return null;
}

/** Whether any provider could serve a request at all (an enabled one with a key, or the legacy secrets). */
export function anyProviderConfigured(providers: ProviderRecord[], env: EnvProvider): boolean {
  const legacyOff = providers.some((p) => p.id === LEGACY_PROVIDER && !p.enabled);
  return providers.some((p) => p.enabled && p.hasKey) || (!legacyOff && !!(env.apiKey && env.baseUrl));
}

export interface Limits {
  dailyLimit: number;
  minuteLimit: number;
  maxOutputCap: number;
  timeoutMs: number;
}

/** Panel settings over environment defaults. */
export function effectiveLimits(env: Limits, settings: AiSettings): Limits {
  return {
    dailyLimit: settings.dailyRequestLimit ?? env.dailyLimit,
    minuteLimit: settings.minuteLimit ?? env.minuteLimit,
    maxOutputCap: settings.maxOutputTokens ?? env.maxOutputCap,
    timeoutMs: settings.requestTimeoutMs ?? env.timeoutMs,
  };
}

/**
 * A provider URL the gateway may call with a key: https, a public DNS name (no IP literal, no
 * localhost or internal names), no credentials, query or fragment. Admin-only input, but the gateway
 * holds keys and runs inside the platform, so it must not be pointed at internal addresses.
 */
export function isSafeProviderUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 300) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port) return false;
  const host = url.hostname.toLowerCase();
  if (!host.includes('.') || host.endsWith('.')) return false;
  if (/^[0-9.]+$/.test(host) || host.startsWith('[') || host.includes(':')) return false; // IP literals
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|svc|cluster)$/.test(host)) return false;
  if (host === 'metadata.google.internal') return false;
  return /^[a-z0-9.-]+$/.test(host);
}

export const PROVIDER_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
