import { act, renderHook } from '@testing-library/react-native';

import { setUiLocale } from '@/i18n';
import { FakeReminderService } from '@/services/reminderTestDoubles';
import { DeviceReminderService, registerReminderService } from '@/services/reminders';
import { DEFAULT_REMINDER, usePreferencesStore } from '@/store/preferencesStore';

import { useReminderSchedule } from './useReminderSchedule';

beforeEach(async () => {
  await setUiLocale('en');
  await act(() => usePreferencesStore.setState({ reminder: DEFAULT_REMINDER, hasHydrated: true }));
});

afterEach(() => registerReminderService(new DeviceReminderService()));

describe('useReminderSchedule', () => {
  it('does nothing while reminders are off (the notifications module is never needed)', async () => {
    const service = new FakeReminderService('granted');
    registerReminderService(service);
    await renderHook(() => useReminderSchedule());
    expect(service.scheduled).toEqual([]);
    expect(service.cancels).toBe(0);
  });

  it('schedules the reminder at the chosen time, in the app language, and again when either changes', async () => {
    const service = new FakeReminderService('granted');
    registerReminderService(service);
    await act(() => usePreferencesStore.setState({ reminder: { enabled: true, hour: 8, minute: 0 } }));
    await renderHook(() => useReminderSchedule());
    expect(service.scheduled).toEqual([
      { time: { hour: 8, minute: 0 }, content: { title: 'Lughati', body: 'Time for your daily lesson. A few minutes is enough!', channelName: 'Daily reminder' } },
    ]);

    await act(() => usePreferencesStore.setState({ reminder: { enabled: true, hour: 20, minute: 0 } }));
    await act(() => setUiLocale('ar'));
    const last = service.scheduled.at(-1)!;
    expect(last.time).toEqual({ hour: 20, minute: 0 });
    expect(last.content).toEqual({ title: 'لغتي', body: 'حان وقت درسك اليومي. بضع دقائق تكفي!', channelName: 'التذكير اليومي' });
  });

  it('never schedules (nor asks) without permission', async () => {
    const service = new FakeReminderService('denied');
    registerReminderService(service);
    await act(() => usePreferencesStore.setState({ reminder: { enabled: true, hour: 8, minute: 0 } }));
    await renderHook(() => useReminderSchedule());
    expect(service.scheduled).toEqual([]);
    expect(service.requests).toBe(0);
  });

  it('waits for the saved preferences before scheduling', async () => {
    const service = new FakeReminderService('granted');
    registerReminderService(service);
    await act(() => usePreferencesStore.setState({ reminder: { enabled: true, hour: 8, minute: 0 }, hasHydrated: false }));
    await renderHook(() => useReminderSchedule());
    expect(service.scheduled).toEqual([]);
  });
});
