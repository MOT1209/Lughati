import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Switch, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { SegmentedControl } from '@/components/SegmentedControl';
import { Button, Text } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import { getReminderService } from '@/services/reminders';
import { usePreferencesStore } from '@/store/preferencesStore';
import { isolateLtr } from '@/utils/bidi';

/** Times offered, on the hour (24-hour clock). A different saved time is shown too. */
export const REMINDER_HOURS = [8, 12, 17, 20, 22] as const;

const label = (hour: number, minute: number) => isolateLtr(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);

/**
 * Turns the daily study reminder on or off and picks its time. Permission is asked only when the
 * learner turns it on; when the system refuses, the setting stays off and says how to allow it.
 * Scheduling itself happens in useReminderSchedule. Renders nothing where reminders are not
 * supported (the web build).
 */
export function ReminderSetting() {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  const reminder = usePreferencesStore((s) => s.reminder);
  const setReminder = usePreferencesStore((s) => s.setReminder);
  const service = getReminderService();
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // A reminder that is on but no longer allowed (revoked in the system settings) is reported.
  useEffect(() => {
    if (!service.supported || !reminder.enabled) return;
    let active = true;
    service
      .getPermission()
      .then((permission) => active && setBlocked(permission !== 'granted'))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [service, reminder.enabled]);

  if (!service.supported) return null;

  // Always build on the stored value, not this render's copy: a time picked a moment earlier
  // must not be undone by a toggle that started before it.
  const latest = () => usePreferencesStore.getState().reminder;

  const onToggle = async (on: boolean) => {
    setFailed(false);
    setBusy(true);
    try {
      if (on) {
        const permission = await service.requestPermission();
        setBlocked(permission !== 'granted');
        if (permission === 'granted') setReminder({ ...latest(), enabled: true });
      } else {
        // The intent goes first, so useReminderSchedule can no longer start a schedule; the
        // cancel then runs after any schedule already in flight (the service keeps the order).
        setReminder({ ...latest(), enabled: false });
        setBlocked(false);
        try {
          await service.cancel();
        } catch (error) {
          // The reminder still exists: show the switch on again, so turning it off can be retried.
          setReminder({ ...latest(), enabled: true });
          throw error;
        }
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const hours = [...new Set<number>([...REMINDER_HOURS, reminder.hour])].sort((a, b) => a - b);
  const current = `${reminder.hour}:${reminder.minute}`;

  return (
    <View style={{ gap: spacing.sm }}>
      <View style={[styles.row, { gap: spacing.md }]}>
        <Text style={styles.flex}>{t('settings.reminderToggle')}</Text>
        <Switch
          value={reminder.enabled}
          onValueChange={(on) => void onToggle(on)}
          disabled={busy}
          accessibilityLabel={t('settings.reminderToggle')}
          trackColor={{ true: colors.primary, false: colors.borderStrong }}
          thumbColor={colors.surface}
        />
      </View>
      {reminder.enabled ? (
        <>
          <Text variant="small" color="textSecondary">
            {t('settings.reminderTime')}
          </Text>
          <SegmentedControl<string>
            accessibilityLabel={t('settings.reminderTime')}
            value={current}
            onChange={(value) => {
              // Ignored while the switch is being changed, so a time cannot re-enable a reminder
              // that is being turned off.
              if (busy) return;
              const [hour, minute] = value.split(':').map(Number);
              setReminder({ ...latest(), hour: hour!, minute: minute! });
            }}
            options={hours.map((hour) => {
              const minute = hour === reminder.hour ? reminder.minute : 0;
              return { value: `${hour}:${minute}`, label: label(hour, minute) };
            })}
          />
        </>
      ) : null}
      <Text variant="caption" color="textSecondary">
        {t('settings.reminderHint')}
      </Text>
      {blocked ? (
        <View style={{ gap: spacing.sm }} accessibilityLiveRegion="polite">
          <Text variant="small" color="error">
            {t('settings.reminderBlocked')}
          </Text>
          <Button
            title={t('settings.reminderOpenSettings')}
            variant="secondary"
            icon="settings-outline"
            onPress={() => void Linking.openSettings().catch(() => undefined)}
          />
        </View>
      ) : null}
      {failed ? (
        <Text variant="small" color="error" accessibilityLiveRegion="polite">
          {t('settings.reminderFailed')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
