import type { ActivityDay } from '@/types';

import { previousDay } from './streaks';

export interface DayMinutes {
  /** Local calendar day, `YYYY-MM-DD`. */
  day: string;
  minutes: number;
  /** 0 = Sunday … 6 = Saturday, from the calendar day itself (no time zone involved). */
  weekday: number;
}

/**
 * The `count` calendar days ending with `today`, oldest first, with the minutes studied on each.
 * Days without recorded activity are 0, so the chart always has one bar per day.
 */
export function recentDays(activity: readonly ActivityDay[], today: string, count = 7): DayMinutes[] {
  const minutes = new Map<string, number>();
  for (const entry of activity) {
    const value = Number.isFinite(entry.minutes) && entry.minutes > 0 ? entry.minutes : 0;
    minutes.set(entry.day, (minutes.get(entry.day) ?? 0) + value);
  }
  const days: string[] = [];
  let cursor = today;
  for (let i = 0; i < count; i += 1) {
    days.unshift(cursor);
    cursor = previousDay(cursor);
  }
  return days.map((day) => ({ day, minutes: minutes.get(day) ?? 0, weekday: new Date(`${day}T00:00:00Z`).getUTCDay() }));
}
