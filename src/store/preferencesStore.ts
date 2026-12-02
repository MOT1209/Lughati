import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { STORAGE_KEYS } from '@/constants/app';
import type { LanguagePreference, ThemePreference } from '@/types';

/** The daily study reminder, a setting of this device (notifications are scheduled per device). */
export interface ReminderPreference {
  enabled: boolean;
  hour: number;
  minute: number;
}

export const DEFAULT_REMINDER: ReminderPreference = { enabled: false, hour: 20, minute: 0 };

interface PreferencesState {
  themePreference: ThemePreference;
  languagePreference: LanguagePreference;
  /** Splash needs this to choose Onboarding vs Login; kept with the other persisted prefs. */
  onboardingSeen: boolean;
  reminder: ReminderPreference;
  hasHydrated: boolean;
  setThemePreference: (value: ThemePreference) => void;
  setLanguagePreference: (value: LanguagePreference) => void;
  completeOnboarding: () => void;
  setReminder: (value: ReminderPreference) => void;
}

const isTheme = (v: unknown): v is ThemePreference => v === 'system' || v === 'light' || v === 'dark';
const isLanguage = (v: unknown): v is LanguagePreference => v === 'system' || v === 'ar' || v === 'en';
const isReminder = (v: unknown): v is ReminderPreference => {
  if (typeof v !== 'object' || v === null) return false;
  const { enabled, hour, minute } = v as Record<string, unknown>;
  const inRange = (n: unknown, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
  return typeof enabled === 'boolean' && inRange(hour, 23) && inRange(minute, 59);
};

export const usePreferencesStore = create<PreferencesState>()(
  persist(
    (set) => ({
      themePreference: 'system',
      languagePreference: 'system',
      onboardingSeen: false,
      reminder: DEFAULT_REMINDER,
      hasHydrated: false,
      setThemePreference: (themePreference) => set({ themePreference }),
      setLanguagePreference: (languagePreference) => set({ languagePreference }),
      completeOnboarding: () => set({ onboardingSeen: true }),
      setReminder: (reminder) => set({ reminder }),
    }),
    {
      name: STORAGE_KEYS.preferences,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ themePreference, languagePreference, onboardingSeen, reminder }) => ({
        themePreference,
        languagePreference,
        onboardingSeen,
        reminder,
      }),
      // Stored values come from disk: an unknown one (older build, manual edit) falls back to the
      // default instead of reaching i18n/layout direction as an unsupported locale.
      merge: (persisted, current) => {
        const saved = (typeof persisted === 'object' && persisted !== null ? persisted : {}) as Record<string, unknown>;
        return {
          ...current,
          themePreference: isTheme(saved.themePreference) ? saved.themePreference : current.themePreference,
          languagePreference: isLanguage(saved.languagePreference) ? saved.languagePreference : current.languagePreference,
          onboardingSeen: typeof saved.onboardingSeen === 'boolean' ? saved.onboardingSeen : current.onboardingSeen,
          reminder: isReminder(saved.reminder) ? saved.reminder : current.reminder,
        };
      },
      // Runs on success and on failure: a corrupt store must not block startup forever.
      onRehydrateStorage: () => () => {
        usePreferencesStore.setState({ hasHydrated: true });
      },
    },
  ),
);
