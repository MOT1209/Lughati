import { ALLOWED_HEADERS, corsHeaders, parseAllowedOrigins } from './cors.ts';

describe('cors', () => {
  const allowed = parseAllowedOrigins(' https://app.example.com/, http://localhost:8081 ,*, javascript:x, https://a.com/path');

  it('keeps only exact http(s) origins and drops wildcards and paths', () => {
    expect(allowed).toEqual(['https://app.example.com', 'http://localhost:8081']);
    expect(parseAllowedOrigins(undefined)).toEqual([]);
  });

  it('echoes an allowed origin with the headers supabase-js sends', () => {
    const h = corsHeaders('https://app.example.com', allowed);
    expect(h['Access-Control-Allow-Origin']).toBe('https://app.example.com');
    expect(h['Access-Control-Allow-Headers']).toBe(ALLOWED_HEADERS);
    expect(h.Vary).toBe('Origin');
  });

  it('gives nothing to unknown or missing origins (native callers send none)', () => {
    expect(corsHeaders('https://evil.example', allowed)).toEqual({});
    expect(corsHeaders(null, allowed)).toEqual({});
    expect(corsHeaders('https://app.example.com', [])).toEqual({});
  });
});
