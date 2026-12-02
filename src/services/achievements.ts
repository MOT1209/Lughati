import { getRepositories } from '@/services/repositories';
import { achievementStats, type AchievementStats } from '@/utils/achievements';
import { dayOf } from '@/utils/day';

/** The achievement figures for one account, from everything stored on the device (all languages). */
export async function loadAchievementStats(userId: string, now: Date = new Date()): Promise<AchievementStats> {
  const snapshot = await getRepositories().snapshots.exportSnapshot(userId);
  return achievementStats(snapshot, dayOf(now));
}
