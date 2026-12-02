// Test-only helper (not a test file itself): an in-memory ReminderService that records calls.
import type { ReminderContent, ReminderPermission, ReminderService, ReminderTime } from './reminders';

export class FakeReminderService implements ReminderService {
  readonly supported = true;
  permission: ReminderPermission;
  /** What the system answers when asked. */
  answer: ReminderPermission;
  scheduled: { time: ReminderTime; content: ReminderContent }[] = [];
  cancels = 0;
  requests = 0;

  constructor(permission: ReminderPermission = 'undetermined', answer: ReminderPermission = 'granted') {
    this.permission = permission;
    this.answer = answer;
  }

  getPermission = async () => this.permission;
  requestPermission = async () => {
    this.requests += 1;
    if (this.permission === 'undetermined') this.permission = this.answer;
    return this.permission;
  };
  scheduleDaily = async (time: ReminderTime, content: ReminderContent) => {
    this.scheduled.push({ time, content });
  };
  cancel = async () => {
    this.cancels += 1;
  };
}
