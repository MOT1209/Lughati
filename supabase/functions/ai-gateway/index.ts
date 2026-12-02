// Supabase Edge Function: ai-gateway. verify_jwt = true (the platform rejects unsigned callers; the
// handler additionally resolves the user from the token and never from the request body).
// Providers, their API keys (Supabase Vault), feature switches and limits are managed in the admin
// panel (migration 20261203000001). The secrets below are optional fallbacks: OPENCODE_ZEN_API_KEY and
// OPENCODE_ZEN_BASE_URL serve models of the legacy provider id 'opencode-zen' until that provider is
// added in the panel; AI_DAILY_REQUEST_LIMIT etc. are the defaults the panel settings override.
// Secrets (supabase secrets set …): OPENCODE_ZEN_API_KEY, OPENCODE_ZEN_BASE_URL (take both from
// the provider's official docs), optional OPENCODE_ZEN_MODELS_URL (full model-list URL when it does not
// sit under the base URL), optional AI_ALLOWED_ORIGINS (web app origins, e.g. https://app.example.com), optional AI_DAILY_REQUEST_LIMIT, AI_MINUTE_LIMIT,
// AI_MAX_OUTPUT_TOKENS, AI_REQUEST_TIMEOUT_MS, HEALTH_CHECK_TOKEN (hourly model check, >= 16 chars). SUPABASE_* are injected by the platform.
import { createClient } from 'npm:@supabase/supabase-js@2';

import { corsHeaders, parseAllowedOrigins } from './cors.ts';
import { callerFromUser, handleHealthCheck, handleRequest, type GatewayEnv } from './handler.ts';
import { LIMITS } from './types.ts';
import { createSupabaseStore } from './supabaseStore.ts';

const allowedOrigins = parseAllowedOrigins(Deno.env.get('AI_ALLOWED_ORIGINS'));
const jsonWith = (cors: Record<string, string>) => (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors } });
const num = (name: string, fallback: number, min: number, max: number) => {
  const v = Number(Deno.env.get(name));
  return Number.isFinite(v) && v >= min && v <= max ? Math.floor(v) : fallback;
};
const sha256 = async (s: string) => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req.headers.get('Origin'), allowedOrigins);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const json = jsonWith(cors);
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const url = Deno.env.get('SUPABASE_URL')!;
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data, error } = await userClient.auth.getUser();
  const caller = error ? null : callerFromUser(data.user as never, new Date());

  let body: unknown = null;
  const raw = await req.text();
  if (raw.length > LIMITS.body) return json(413, { error: 'too_large' });
  try {
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: 'invalid_json' });
  }

  const env: GatewayEnv = {
    baseUrl: Deno.env.get('OPENCODE_ZEN_BASE_URL') ?? null,
    modelsUrl: Deno.env.get('OPENCODE_ZEN_MODELS_URL') ?? null,
    apiKey: Deno.env.get('OPENCODE_ZEN_API_KEY') ?? null,
    timeoutMs: num('AI_REQUEST_TIMEOUT_MS', 20_000, 1000, 60_000),
    dailyLimit: num('AI_DAILY_REQUEST_LIMIT', 40, 1, 10_000),
    minuteLimit: num('AI_MINUTE_LIMIT', 6, 1, 120),
    maxOutputCap: num('AI_MAX_OUTPUT_TOKENS', 700, 50, 4000),
  };
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const deps = { store: createSupabaseStore(admin), fetch: fetch as never, env, now: () => new Date(), sha256 };
  try {
    // Hourly pg_cron call (migration 20261202000002): authorised by HEALTH_CHECK_TOKEN, not by a user.
    if (body && typeof body === 'object' && (body as { health?: unknown }).health === 'check') {
      const res = await handleHealthCheck(req.headers.get('x-health-token'), Deno.env.get('HEALTH_CHECK_TOKEN') ?? null, deps);
      return json(res.status, res.body);
    }
    const res = await handleRequest({ body, caller }, deps);
    return json(res.status, res.body);
  } catch {
    // Internal details (provider/database errors) are never returned to the client.
    return json(500, { error: 'internal_error' });
  }
});
