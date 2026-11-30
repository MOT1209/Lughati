import { Platform } from 'react-native';

/**
 * Absolute URL on this web app (origin + base path) for e-mail links (password reset, verification). Undefined on
 * native, where the Supabase project's default Site URL applies. The origin must be listed under
 * Authentication > URL Configuration > Redirect URLs, or Supabase falls back to the Site URL.
 */
export function webRedirectUrl(path: string): string | undefined {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
  // The app is served under a sub-path (app.json experiments.baseUrl, e.g. /app); expo-router reads the same variable.
  const base = (process.env.EXPO_BASE_URL ?? '').replace(/\/+$/, '');
  return `${window.location.origin}${base}${path}`;
}
