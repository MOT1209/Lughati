import type { SupabaseClient } from '@supabase/supabase-js';

import { getSupabase } from '../backend/client';
import { AIError, type AIContext, type AIFeature } from './types';

/** One door for every AI feature. The app never talks to a model provider; the gateway does, with server-side keys. */
export interface AIGateway {
  readonly id: string;
  call(feature: AIFeature, context: AIContext, payload: Record<string, unknown>): Promise<unknown>;
  /** Which features the administrator has switched on; null when unknown (offline, no backend). */
  featureStatus?(): Promise<Partial<Record<AIFeature, boolean>> | null>;
}

const TIMEOUT_MS = 30_000;

export class RemoteAIGateway implements AIGateway {
  readonly id = 'remote';
  constructor(private readonly client: SupabaseClient) {}

  async call(feature: AIFeature, context: AIContext, payload: Record<string, unknown>): Promise<unknown> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AIError('timeout')), TIMEOUT_MS);
    });
    try {
      const { data, error } = await Promise.race([this.client.functions.invoke('ai-gateway', { body: { feature, context, payload } }), timeout]);
      if (error) throw await mapInvokeError(error);
      return data;
    } catch (error) {
      throw error instanceof AIError ? error : new AIError('network');
    } finally {
      clearTimeout(timer);
    }
  }

  async featureStatus(): Promise<Partial<Record<AIFeature, boolean>> | null> {
    try {
      const { data, error } = await this.client.functions.invoke('ai-gateway', { body: { status: 'features' } });
      if (error || !data || typeof data !== 'object') return null;
      const features = (data as { features?: unknown }).features;
      if (!features || typeof features !== 'object') return null;
      const out: Partial<Record<AIFeature, boolean>> = {};
      for (const [k, v] of Object.entries(features as Record<string, unknown>)) {
        if (typeof v === 'boolean') out[k as AIFeature] = v;
      }
      return out;
    } catch {
      return null;
    }
  }
}

/** The server's error code from an HTTP error response, when it sent one (never shown as text). */
async function serverCode(context: unknown): Promise<string | null> {
  try {
    const res = context as { clone?: () => { json(): Promise<unknown> }; json?: () => Promise<unknown> };
    const body = (await (res.clone ? res.clone().json() : res.json?.())) as { error?: unknown } | undefined;
    return typeof body?.error === 'string' ? body.error : null;
  } catch {
    return null;
  }
}

async function mapInvokeError(error: unknown): Promise<AIError> {
  const e = error as { name?: string; context?: { status?: number } };
  // A 503 is either an outage or a feature the administrator switched off: only the code tells them apart.
  if (e?.context?.status === 503 && (await serverCode(e.context)) === 'feature_disabled') return new AIError('disabled');
  if (e?.name === 'FunctionsFetchError') return new AIError('network');
  switch (e?.context?.status) {
    case 400:
      return new AIError('invalid');
    case 401:
    case 403:
      return new AIError('auth');
    case 404:
      return new AIError('not_found');
    case 429:
      return new AIError('rate_limited');
    case 502:
      return new AIError('invalid_output');
    case 503:
      return new AIError('unavailable');
    case 504:
      return new AIError('timeout');
    default:
      return new AIError('unknown');
  }
}

/** Used when the build has no backend: AI features say so instead of pretending. */
export class UnavailableAIGateway implements AIGateway {
  readonly id = 'unavailable';
  async call(): Promise<unknown> {
    throw new AIError('unavailable');
  }
}

let current: AIGateway | null = null;

export function getAIGateway(): AIGateway {
  if (current) return current;
  const client = getSupabase();
  current = client ? new RemoteAIGateway(client) : new UnavailableAIGateway();
  return current;
}

export function registerAIGateway(gateway: AIGateway | null): void {
  current = gateway;
}
