import type { VocabularyReviewState } from '@/types';

/** How many hard words the Progress tab lists. */
export const HARD_WORDS_LIMIT = 5;

/**
 * The words the learner gets wrong most in review: only words missed at least once, most misses
 * first, then the larger share of misses, then the id (so the order is stable). It reads the
 * review counters only; lesson quizzes do not keep per-word results.
 */
export function hardestWords(states: readonly VocabularyReviewState[], limit = HARD_WORDS_LIMIT): VocabularyReviewState[] {
  const share = (s: VocabularyReviewState) => s.wrongCount / Math.max(1, s.wrongCount + s.correctCount);
  return states
    .filter((s) => Number.isFinite(s.wrongCount) && s.wrongCount > 0)
    .sort((a, b) => b.wrongCount - a.wrongCount || share(b) - share(a) || a.wordId.localeCompare(b.wordId))
    .slice(0, Math.max(0, limit));
}
