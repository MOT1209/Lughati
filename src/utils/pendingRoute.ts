/**
 * "Return to where you were going": a signed-out visitor who opens a protected link (for example
 * /app/learn) is sent to sign in; after signing in they land on that page instead of Home.
 * Web only (the browser address is the deep link). The path is kept in memory for this page
 * load and only same-app paths are accepted, so it can never become an open redirect.
 */
/** Signed-in pages worth returning to; anything else (sign-in pages, unknown paths) is not remembered. */
const APP_PREFIXES = ['/home', '/learn', '/review', '/progress', '/profile', '/settings', '/language-selection', '/ai', '/lesson/', '/whiteboard', '/admin'];
const SAFE_PATH = /^\/[A-Za-z0-9\-_/.]*$/;

/** The in-app path for a browser pathname under `base` (e.g. /app), or null when it must not be remembered. */
export function appPathFrom(pathname: string, base: string): string | null {
  const b = base.replace(/\/+$/, '');
  let path = pathname;
  if (b) {
    if (path === b) path = '/';
    else if (path.startsWith(`${b}/`)) path = path.slice(b.length);
    else return null;
  }
  path = path.replace(/\/+$/, '') || '/';
  if (path.startsWith('//') || !SAFE_PATH.test(path) || path.includes('..')) return null;
  return APP_PREFIXES.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`)) ? path : null;
}

export interface PendingRoute {
  /** Called once with the path the page was opened at (null on native or when not remembered). */
  captureInitial(path: string | null): void;
  /**
   * Called while rendering the splash (safe to call repeatedly). The first call decides: signed out
   * arms the captured path, signed in drops it (that visitor already reached the page). Returns the
   * armed path while signed in with a finished profile.
   */
  peek(state: { hasSession: boolean; hasLanguageProfile: boolean }): string | null;
  /** Forget the armed path once the splash has redirected to it. */
  clear(): void;
  /** True while `path` is the captured, not yet handled address (the not-found page sends it to the splash). */
  isPending(path: string): boolean;
}

/** `readInitial` supplies the opening address lazily, on first use, before any redirect has run. */
export function createPendingRoute(readInitial: () => string | null = () => null): PendingRoute {
  let initial: string | null = null;
  let captured = false;
  let armed: string | null = null;
  let seenSplash = false;
  const ensure = () => {
    if (captured) return;
    captured = true;
    initial = readInitial();
  };
  return {
    captureInitial(path) {
      captured = true;
      initial = path;
    },
    peek({ hasSession, hasLanguageProfile }) {
      ensure();
      if (!seenSplash) {
        seenSplash = true;
        if (!hasSession) armed = initial;
        initial = null;
      }
      return hasSession && hasLanguageProfile ? armed : null;
    },
    clear() {
      armed = null;
    },
    isPending(path) {
      ensure();
      return initial !== null && initial === path;
    },
  };
}

/** The app's single instance: on the web it reads the address the page was opened at. */
export const pendingRoute = createPendingRoute(() =>
  typeof window !== 'undefined' && window.location && typeof document !== 'undefined' ? appPathFrom(window.location.pathname, process.env.EXPO_BASE_URL ?? '') : null,
);
