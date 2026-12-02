import { useAsyncData } from '@/hooks/useAsyncData';
import { getRepositories } from '@/services/repositories';
import { useAuthStore } from '@/store/authStore';
import { useLearningStore } from '@/store/learningStore';
import type { LanguageCode, Vocabulary, VocabularyReviewState } from '@/types';
import { dayOf } from '@/utils/day';
import { hardestWords } from '@/utils/hardWords';
import { recentDays, type DayMinutes } from '@/utils/weeklyActivity';

export interface HardWord {
  word: Vocabulary;
  state: VocabularyReviewState;
}

export interface ProgressInsights {
  /** The last seven calendar days, oldest first (study is per account, all languages). */
  week: DayMinutes[];
  today: string;
  /** The daily goal of the language being learned, for the chart's reference line. */
  goalMinutes: number;
  hardWords: HardWord[];
}

/** The Progress tab's week chart and hardest words; reloads whenever recorded learning changes. */
export function useProgressInsights(language: LanguageCode | null) {
  const userId = useAuthStore((s) => s.session?.user.id ?? '');
  const progressVersion = useLearningStore((s) => s.progressVersion);
  return useAsyncData<ProgressInsights | null>(async () => {
    if (!language) return null;
    const repos = getRepositories();
    const today = dayOf(new Date());
    const [activity, plan, states] = await Promise.all([
      repos.activity.getRecent(userId, 7),
      repos.plans.get(userId, language),
      repos.reviews.getAll(userId, language),
    ]);
    const hardest = hardestWords(states);
    const words = new Map((await repos.lessons.getWords(hardest.map((s) => s.wordId))).map((w) => [w.id, w]));
    return {
      week: recentDays(activity, today),
      today,
      goalMinutes: plan.dailyGoalMinutes,
      hardWords: hardest.flatMap((state) => {
        const word = words.get(state.wordId);
        return word ? [{ word, state }] : [];
      }),
    };
  }, [userId, language, progressVersion]);
}
