import type { KeyValueStorage } from '../storage';

// Web has no Keystore: expo-secure-store's web module is an empty object. The Supabase session is
// kept in the browser's localStorage instead (the library default). It is readable by any script
// on the same origin, so the web build must keep a strict CSP and ship no third-party scripts.
// Every access is guarded: storage can be missing or throw (private mode, blocked site data).
export function createSecureStorage(): KeyValueStorage {
  const area = (): Storage | null => {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
      return null;
    }
  };
  return {
    async getItem(key) {
      try {
        return area()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    async setItem(key, value) {
      try {
        area()?.setItem(key, value);
      } catch {
        /* session just won't persist across reloads */
      }
    },
    async removeItem(key) {
      try {
        area()?.removeItem(key);
      } catch {
        /* nothing to remove */
      }
    },
  };
}
