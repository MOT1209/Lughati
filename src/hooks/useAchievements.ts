import { useAsyncData } from '@/hooks/useAsyncData';
import { loadAchievementStats } from '@/services/achievements';
import { useAuthStore } from '@/store/authStore';
import { useLearningStore } from '@/store/learningStore';
import { evaluateAchievements } from '@/utils/achievements';

/** Every achievement with its progress; reloads whenever recorded learning changes. */
export function useAchievements() {
  const userId = useAuthStore((s) => s.session?.user.id ?? '');
  const progressVersion = useLearningStore((s) => s.progressVersion);
  return useAsyncData(async () => evaluateAchievements(await loadAchievementStats(userId)), [userId, progressVersion]);
}
