import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { setUiLocale } from '@/i18n';
import { FakeReminderService } from '@/services/reminderTestDoubles';
import { DeviceReminderService, registerReminderService } from '@/services/reminders';
import { DEFAULT_REMINDER, usePreferencesStore } from '@/store/preferencesStore';
import { isolateLtr } from '@/utils/bidi';

import { ReminderSetting } from './ReminderSetting';

beforeEach(async () => {
  await setUiLocale('en');
  await act(() => usePreferencesStore.setState({ reminder: DEFAULT_REMINDER }));
});

afterEach(() => {
  registerReminderService(new DeviceReminderService());
  jest.restoreAllMocks();
});

const toggle = () => screen.getByRole('switch', { name: 'Remind me to study every day' });

describe('ReminderSetting', () => {
  it('is off by default and shows no time until turned on', async () => {
    registerReminderService(new FakeReminderService());
    await render(<ReminderSetting />);
    expect(toggle().props.value).toBe(false);
    expect(screen.queryByRole('radiogroup', { name: 'Reminder time' })).toBeNull();
    expect(screen.getByText(/Nothing is sent to our servers/)).toBeTruthy();
  });

  it('asks for permission when turned on and saves the choice once allowed', async () => {
    const service = new FakeReminderService('undetermined', 'granted');
    registerReminderService(service);
    await render(<ReminderSetting />);
    await act(async () => {
      await fireEvent(toggle(), 'valueChange', true);
    });
    expect(service.requests).toBe(1);
    expect(usePreferencesStore.getState().reminder).toEqual({ enabled: true, hour: 20, minute: 0 });
    expect(screen.getByRole('radio', { name: isolateLtr('20:00') })).toBeChecked();
    expect(screen.queryByText(/Notifications are turned off/)).toBeNull();
  });

  it('stays off and explains how to allow notifications when the system refuses', async () => {
    const service = new FakeReminderService('undetermined', 'denied');
    registerReminderService(service);
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await render(<ReminderSetting />);
    await act(async () => {
      await fireEvent(toggle(), 'valueChange', true);
    });
    expect(usePreferencesStore.getState().reminder.enabled).toBe(false);
    expect(screen.getByText(/Notifications are turned off for this app/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Open device settings' }));
    expect(openSettings).toHaveBeenCalled();
  });

  it('changes the time and cancels the reminder when turned off', async () => {
    const service = new FakeReminderService('granted');
    registerReminderService(service);
    await act(() => usePreferencesStore.setState({ reminder: { enabled: true, hour: 20, minute: 0 } }));
    await render(<ReminderSetting />);
    await fireEvent.press(screen.getByRole('radio', { name: isolateLtr('08:00') }));
    expect(usePreferencesStore.getState().reminder).toEqual({ enabled: true, hour: 8, minute: 0 });
    await act(async () => {
      await fireEvent(toggle(), 'valueChange', false);
    });
    expect(usePreferencesStore.getState().reminder).toEqual({ enabled: false, hour: 8, minute: 0 });
    expect(service.cancels).toBe(1);
  });

  it('stays on and says so when cancelling fails, so turning it off can be retried', async () => {
    const service = new FakeReminderService('granted');
    service.cancel = async () => {
      throw new Error('busy');
    };
    registerReminderService(service);
    await act(() => usePreferencesStore.setState({ reminder: { enabled: true, hour: 20, minute: 0 } }));
    await render(<ReminderSetting />);
    await act(async () => {
      await fireEvent(toggle(), 'valueChange', false);
    });
    expect(usePreferencesStore.getState().reminder.enabled).toBe(true);
    expect(screen.getByText('We could not change the reminder. Please try again.')).toBeTruthy();
  });

  it('ignores a time picked while the reminder is being turned off', async () => {
    const service = new FakeReminderService('granted');
    let finishCancel!: () => void;
    service.cancel = () => new Promise<void>((resolve) => (finishCancel = resolve));
    registerReminderService(service);
    await act(() => usePreferencesStore.setState({ reminder: { enabled: true, hour: 20, minute: 0 } }));
    await render(<ReminderSetting />);
    let turningOff!: Promise<void>;
    await act(async () => {
      turningOff = Promise.resolve(fireEvent(toggle(), 'valueChange', false));
    });
    // Off is saved first, so the time picker is gone and a late press cannot re-enable it.
    expect(usePreferencesStore.getState().reminder).toEqual({ enabled: false, hour: 20, minute: 0 });
    expect(screen.queryByRole('radio', { name: isolateLtr('08:00') })).toBeNull();
    await act(async () => {
      finishCancel();
      await turningOff;
    });
    expect(usePreferencesStore.getState().reminder).toEqual({ enabled: false, hour: 20, minute: 0 });
  });

  it('warns when a reminder that is on is no longer allowed by the system', async () => {
    registerReminderService(new FakeReminderService('denied'));
    await act(() => usePreferencesStore.setState({ reminder: { enabled: true, hour: 20, minute: 0 } }));
    await render(<ReminderSetting />);
    expect(await screen.findByText(/Notifications are turned off for this app/)).toBeTruthy();
  });

  it('keeps a saved time that is not among the offered ones', async () => {
    registerReminderService(new FakeReminderService('granted'));
    await act(() => usePreferencesStore.setState({ reminder: { enabled: true, hour: 6, minute: 45 } }));
    await render(<ReminderSetting />);
    expect(screen.getByRole('radio', { name: isolateLtr('06:45') })).toBeChecked();
  });
});
