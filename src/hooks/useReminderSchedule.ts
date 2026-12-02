import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { getReminderService, type ReminderContent } from '@/services/reminders';
import { usePreferencesStore } from '@/store/preferencesStore';

/** The reminder's texts in the current UI language. */
export function reminderContent(t: (key: 'app.name' | 'reminder.body' | 'reminder.channel') => string): ReminderContent {
  return { title: t('app.name'), body: t('reminder.body'), channelName: t('reminder.channel') };
}

/**
 * The one place that schedules the daily reminder: at startup and whenever its time or the UI
 * language changes, so the notification text always follows the app language. It schedules only
 * when the learner turned reminders on and notifications are allowed; it never asks for
 * permission itself (Settings does, when the learner turns it on). Turning it off cancels it in
 * Settings, so a learner who never used reminders never loads the notifications module.
 * Failures are ignored: a reminder is a nicety and must never break the app.
 */
export function useReminderSchedule(): void {
  const { t, i18n } = useTranslation();
  const hasHydrated = usePreferencesStore((s) => s.hasHydrated);
  const { enabled, hour, minute } = usePreferencesStore((s) => s.reminder);
  const language = i18n.language;

  useEffect(() => {
    if (!hasHydrated || !enabled) return;
    const service = getReminderService();
    if (!service.supported) return;
    let cancelled = false;
    void (async () => {
      try {
        if ((await service.getPermission()) !== 'granted' || cancelled) return;
        // Re-read the stored intent right before scheduling (no await in between). The effect
        // cleanup normally stops a stale run already; this keeps it safe even if a store change
        // lands before React has re-rendered.
        const now = usePreferencesStore.getState().reminder;
        if (!now.enabled || now.hour !== hour || now.minute !== minute) return;
        await service.scheduleDaily({ hour, minute }, reminderContent(t));
      } catch {
        // Ignored on purpose (see above).
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hasHydrated, enabled, hour, minute, language, t]);
}
