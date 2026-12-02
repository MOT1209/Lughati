import { Platform } from 'react-native';

/**
 * The daily study reminder: one local notification, scheduled on the device by the device. Nothing
 * is sent to a server and no push token is ever requested (Expo Go on Android dropped remote push
 * in SDK 53; local notifications still work there). Screens never import expo-notifications: they
 * go through this seam, and the module itself is loaded only once a learner turns reminders on, so
 * nobody else pays for it (or sees Expo Go's warnings about it).
 */

export interface ReminderTime {
  hour: number;
  minute: number;
}

export interface ReminderContent {
  title: string;
  body: string;
  /** Android shows this name in the app's notification settings. */
  channelName: string;
}

export type ReminderPermission = 'granted' | 'denied' | 'undetermined';

export interface ReminderService {
  /** False where the platform cannot schedule local notifications (the web build). */
  readonly supported: boolean;
  getPermission(): Promise<ReminderPermission>;
  /** Asks the system when the answer is still open; returns the resulting state. */
  requestPermission(): Promise<ReminderPermission>;
  /** Replaces any earlier reminder with one at `time` every day. */
  scheduleDaily(time: ReminderTime, content: ReminderContent): Promise<void>;
  cancel(): Promise<void>;
}

/** Fixed id, so scheduling again replaces the reminder instead of adding a second one. */
export const REMINDER_ID = 'lughati-daily-reminder';
export const REMINDER_CHANNEL_ID = 'daily-reminder';

const toPermission = (status: { granted: boolean; status: string }): ReminderPermission =>
  status.granted ? 'granted' : status.status === 'undetermined' ? 'undetermined' : 'denied';

const validTime = ({ hour, minute }: ReminderTime): ReminderTime => ({
  hour: Math.min(23, Math.max(0, Math.trunc(Number.isFinite(hour) ? hour : 0))),
  minute: Math.min(59, Math.max(0, Math.trunc(Number.isFinite(minute) ? minute : 0))),
});

export class DeviceReminderService implements ReminderService {
  readonly supported = true;

  // Loaded on first use only (see the note at the top of this file). A plain require keeps it
  // lazy under Metro and Jest alike (Jest cannot run dynamic import() without VM modules).
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deliberate lazy load, see above
  private load = async (): Promise<typeof import('expo-notifications')> => require('expo-notifications');

  async getPermission(): Promise<ReminderPermission> {
    return toPermission(await (await this.load()).getPermissionsAsync());
  }

  async requestPermission(): Promise<ReminderPermission> {
    const notifications = await this.load();
    const current = toPermission(await notifications.getPermissionsAsync());
    if (current !== 'undetermined') return current;
    return toPermission(await notifications.requestPermissionsAsync());
  }

  // Schedule and cancel run one at a time, in the order they were asked for: a cancel that comes
  // while a schedule is still in flight runs after it, so turning reminders off never leaves a
  // reminder from an earlier schedule behind.
  private queue: Promise<unknown> = Promise.resolve();
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  scheduleDaily(time: ReminderTime, content: ReminderContent): Promise<void> {
    return this.serial(async () => {
      const notifications = await this.load();
      // The channel first: if that fails, the reminder already scheduled is left in place.
      if (Platform.OS === 'android') {
        await notifications.setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
          name: content.channelName,
          importance: notifications.AndroidImportance.DEFAULT,
        });
      }
      // Cancel before scheduling so there is never a second reminder, whatever the platform does
      // with a repeated identifier.
      await notifications.cancelScheduledNotificationAsync(REMINDER_ID);
      const { hour, minute } = validTime(time);
      await notifications.scheduleNotificationAsync({
        identifier: REMINDER_ID,
        content: { title: content.title, body: content.body },
        trigger: { type: notifications.SchedulableTriggerInputTypes.DAILY, hour, minute, channelId: REMINDER_CHANNEL_ID },
      });
    });
  }

  cancel(): Promise<void> {
    return this.serial(async () => {
      await (await this.load()).cancelScheduledNotificationAsync(REMINDER_ID);
    });
  }
}

/** The web build: the browser has no scheduled notifications, so the setting is hidden there. */
export class UnsupportedReminderService implements ReminderService {
  readonly supported = false;
  getPermission = async (): Promise<ReminderPermission> => 'denied';
  requestPermission = async (): Promise<ReminderPermission> => 'denied';
  scheduleDaily = async (): Promise<void> => undefined;
  cancel = async (): Promise<void> => undefined;
}

let service: ReminderService = Platform.OS === 'web' ? new UnsupportedReminderService() : new DeviceReminderService();

export function getReminderService(): ReminderService {
  return service;
}

export function registerReminderService(next: ReminderService): void {
  service = next;
}
