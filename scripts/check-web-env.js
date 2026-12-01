#!/usr/bin/env node
// Runs before the web export. On a Vercel *production* build it fails the build when the two public
// Supabase variables are missing or malformed, so a release can never ship a web app that cannot
// sign in (Vercel keeps the previous deployment live when a build fails). Elsewhere it only warns.
// It mirrors src/services/backend/config.ts and never prints the values themselves.
const url = (process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim();
const key = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '').trim();
const strict = process.env.VERCEL_ENV === 'production';

const problems = [];
if (!url) problems.push('EXPO_PUBLIC_SUPABASE_URL is not set');
else if (!/^https:\/\/[^\s/]+$/.test(url.replace(/\/+$/, ''))) {
  problems.push('EXPO_PUBLIC_SUPABASE_URL must be only the project URL, like https://<ref>.supabase.co (no path, quotes or spaces)');
}
if (!key) problems.push('EXPO_PUBLIC_SUPABASE_ANON_KEY is not set');
else {
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
      if (payload.role === 'service_role') problems.push('EXPO_PUBLIC_SUPABASE_ANON_KEY holds the service_role key: use the anon / publishable key');
    } catch {
      /* not a JWT: publishable keys are accepted as they are */
    }
  }
}

if (problems.length === 0) {
  console.log('[check-web-env] Supabase configuration found: the web app will connect to the backend.');
} else {
  const where = `VERCEL_ENV=${process.env.VERCEL_ENV || 'unset'}`;
  for (const p of problems) console[strict ? 'error' : 'warn'](`[check-web-env] ${p} (${where})`);
  if (strict) {
    console.error('[check-web-env] Set both variables for the Production environment in Vercel (Settings > Environment Variables), then redeploy. See docs/WEB_DEPLOYMENT.md.');
    process.exit(1);
  }
  console.warn('[check-web-env] Building anyway: this web build cannot sign in.');
}
