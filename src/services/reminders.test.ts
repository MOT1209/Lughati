import { Platform } from 'react-native';

import { DeviceReminderService, REMINDER_CHANNEL_ID, REMINDER_ID, UnsupportedReminderService } from './reminders';

const mockNotifications = {
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'id'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { DAILY: 'daily' },
};
jest.mock('expo-notifications', () => mockNotifications);

const content = { title: 'Lughati', body: 'Time!', channelName: 'Daily reminder' };

beforeEach(() => jest.clearAllMocks());

describe('DeviceReminderService', () => {
  it('reads the permission and asks only while the answer is still open', async () => {
    const service = new DeviceReminderService();
    mockNotifications.getPermissionsAsync.mockResolvedValue({ granted: false, status: 'undetermined' });
    mockNotifications.requestPermissionsAsync.mockResolvedValue({ granted: true, status: 'granted' });
    expect(await service.getPermission()).toBe('undetermined');
    expect(await service.requestPermission()).toBe('granted');

    mockNotifications.getPermissionsAsync.mockResolvedValue({ granted: false, status: 'denied' });
    mockNotifications.requestPermissionsAsync.mockClear();
    expect(await service.requestPermission()).toBe('denied');
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('replaces the reminder with one daily trigger under a fixed id', async () => {
    await new DeviceReminderService().scheduleDaily({ hour: 20, minute: 30 }, content);
    expect(mockNotifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(REMINDER_ID);
    expect(mockNotifications.scheduleNotificationAsync).toHaveBeenCalledWith({
      identifier: REMINDER_ID,
      content: { title: 'Lughati', body: 'Time!' },
      trigger: { type: 'daily', hour: 20, minute: 30, channelId: REMINDER_CHANNEL_ID },
    });
  });

  it('clamps an impossible time instead of failing', async () => {
    await new DeviceReminderService().scheduleDaily({ hour: 27.9, minute: Number.NaN }, content);
    expect(mockNotifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({ trigger: expect.objectContaining({ hour: 23, minute: 0 }) }),
    );
  });

  it('creates the Android channel, named in the app language, before scheduling', async () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    try {
      await new DeviceReminderService().scheduleDaily({ hour: 8, minute: 0 }, content);
      expect(mockNotifications.setNotificationChannelAsync).toHaveBeenCalledWith(REMINDER_CHANNEL_ID, { name: 'Daily reminder', importance: 3 });
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  });
});

describe('UnsupportedReminderService', () => {
  it('reports no support and does nothing', async () => {
    const service = new UnsupportedReminderService();
    expect(service.supported).toBe(false);
    expect(await service.requestPermission()).toBe('denied');
    await service.scheduleDaily();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });
});
