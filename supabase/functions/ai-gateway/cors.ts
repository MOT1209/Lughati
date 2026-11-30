// CORS for browser callers (the web build). The native apps send no Origin header and are
// unaffected. An origin is echoed back only when it is on the explicit allow-list
// (AI_ALLOWED_ORIGINS, comma separated, exact match); there is no wildcard.
export const ALLOWED_HEADERS = 'authorization, x-client-info, apikey, content-type';

export function parseAllowedOrigins(raw: string | null | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => /^https?:\/\/[^\s/]+$/.test(s));
}

/** CORS headers for this request, or {} when the origin is absent or not allowed. */
export function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': ALLOWED_HEADERS,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}
