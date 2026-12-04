import type { SupabaseClient } from '@supabase/supabase-js';

import { getSupabase } from '../backend/client';
import { AIError, type AIContext, type AIFeature } from './types';

/** One door for every AI feature. The app never talks to a model provider; the gateway does, with server-side keys. */
export interface AIGateway {
  readonly id: string;
  call(feature: AIFeature, context: AIContext, payload: Record<string, unknown>): Promise<unknown>;
  /** Which features the administrator has switched on; null when unknown (offline, no backend). */
  featureStatus?(): Promise<Partial<Record<AIFeature, boolean>> | null>;
  /**
   * Request formats the server version offers (e.g. 'tutor.board'); [] from a server that predates
   * them, null when the server could not be asked. A gateway without this method is trusted as is.
   */
  capabilities?(): Promise<readonly string[] | null>;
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

  /**
   * Kept for the session only when the server listed something: a failed answer or an empty list (an
   * older gateway that may be updated meanwhile) is asked again next time, so no restart is needed.
   */
  private caps: Promise<readonly string[] | null> | null = null;

  capabilities(): Promise<readonly string[] | null> {
    const pending = (this.caps ??= this.statusBody().then((data) => {
      if (!data) return null;
      const list = (data as { capabilities?: unknown }).capabilities;
      return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string') : [];
    }));
    return pending.then((caps) => {
      if ((caps === null || caps.length === 0) && this.caps === pending) this.caps = null;
      return caps;
    });
  }

  private async statusBody(): Promise<object | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Bounded like call(): a stalled status request must not hold a board explanation forever.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AIError('timeout')), TIMEOUT_MS);
    });
    try {
      const { data, error } = await Promise.race([this.client.functions.invoke('ai-gateway', { body: { status: 'features' } }), timeout]);
      // A gateway older than the status question rejects it as a bad request: it answered, it just offers nothing.
      if (error) return (error as { context?: { status?: number } }).context?.status === 400 ? {} : null;
      return !data || typeof data !== 'object' ? null : data;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async featureStatus(): Promise<Partial<Record<AIFeature, boolean>> | null> {
    try {
      const data = await this.statusBody();
      if (!data) return null;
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
