import type { IconName } from '@/components/ui';
import type { Snapshot } from '@/services/sync/types';

import { computeStreakStats } from './streaks';

/**
 * Achievements are derived, never stored: every figure comes from data the app already keeps and
 * syncs (progress, lesson attempts, activity days, vocabulary reviews). So they need no table, no
 * migration and no new data flow, a second device shows the same ones after a sync, and nothing
 * can be "unlocked" that the learner did not actually do. The catch, kept honest: there is no
 * unlock date, only "reached" or "not yet".
 */
export interface AchievementStats {
  /** Lessons completed (passed), over every language. */
  lessonsCompleted: number;
  /** Lesson runs (not practice) with every answer right. */
  perfectLessons: number;
  wordsLearned: number;
  totalXp: number;
  minutesLearned: number;
  /** Longest run of consecutive activity days. */
  bestStreak: number;
  /** Distinct words reviewed at least once. */
  reviewedWords: number;
  /** Languages with at least one completed lesson. */
  languagesLearned: number;
}

export type AchievementMetric = keyof AchievementStats;

export interface AchievementDefinition {
  /** Stable id; also the i18n key under `achievements.items`. Never rename one that shipped. */
  id: string;
  icon: IconName;
  metric: AchievementMetric;
  target: number;
}

export interface AchievementStatus extends AchievementDefinition {
  /** Progress towards the target, capped at the target. */
  current: number;
  unlocked: boolean;
}

/** In display order: grouped by metric, easiest first. */
export const ACHIEVEMENTS: readonly AchievementDefinition[] = [
  { id: 'first-lesson', icon: 'ribbon-outline', metric: 'lessonsCompleted', target: 1 },
  { id: 'lessons-10', icon: 'school-outline', metric: 'lessonsCompleted', target: 10 },
  { id: 'lessons-40', icon: 'trophy-outline', metric: 'lessonsCompleted', target: 40 },
  { id: 'perfect-1', icon: 'star-outline', metric: 'perfectLessons', target: 1 },
  { id: 'perfect-5', icon: 'medal-outline', metric: 'perfectLessons', target: 5 },
  { id: 'words-25', icon: 'text-outline', metric: 'wordsLearned', target: 25 },
  { id: 'words-100', icon: 'library-outline', metric: 'wordsLearned', target: 100 },
  { id: 'streak-3', icon: 'flame-outline', metric: 'bestStreak', target: 3 },
  { id: 'streak-7', icon: 'flame', metric: 'bestStreak', target: 7 },
  { id: 'streak-30', icon: 'bonfire-outline', metric: 'bestStreak', target: 30 },
  { id: 'xp-500', icon: 'flash-outline', metric: 'totalXp', target: 500 },
  { id: 'xp-2000', icon: 'flash', metric: 'totalXp', target: 2000 },
  { id: 'minutes-60', icon: 'time-outline', metric: 'minutesLearned', target: 60 },
  { id: 'minutes-600', icon: 'hourglass-outline', metric: 'minutesLearned', target: 600 },
  { id: 'reviews-25', icon: 'repeat-outline', metric: 'reviewedWords', target: 25 },
  { id: 'polyglot', icon: 'globe-outline', metric: 'languagesLearned', target: 2 },
];

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

/** The figures behind every achievement, from one account's data (`today` = local `YYYY-MM-DD`). */
export function achievementStats(snapshot: Snapshot, today: string): AchievementStats {
  const records = Object.values(snapshot.progress).filter((record) => record !== undefined);
  const sum = (pick: (record: (typeof records)[number]) => unknown) => records.reduce((total, record) => total + count(pick(record)), 0);
  const lessonRuns = snapshot.attempts.filter((attempt) => attempt.kind !== 'practice');
  return {
    lessonsCompleted: sum((record) => new Set(record.completedLessonIds).size),
    perfectLessons: lessonRuns.filter((attempt) => attempt.result.total > 0 && attempt.result.correct >= attempt.result.total).length,
    wordsLearned: sum((record) => record.wordsLearned),
    totalXp: sum((record) => record.totalXp),
    minutesLearned: sum((record) => record.minutesLearned),
    bestStreak: computeStreakStats(
      snapshot.activity.map((day) => day.day),
      today,
    ).best,
    reviewedWords: new Set(snapshot.reviews.filter((review) => review.lastReviewedAt).map((review) => review.wordId)).size,
    languagesLearned: records.filter((record) => record.completedLessonIds.length > 0).length,
  };
}

export function evaluateAchievements(stats: AchievementStats): AchievementStatus[] {
  return ACHIEVEMENTS.map((definition) => {
    const value = count(stats[definition.metric]);
    return { ...definition, current: Math.min(value, definition.target), unlocked: value >= definition.target };
  });
}

/** Achievements reached in `after` that were not reached in `before`, in display order. */
export function newlyUnlocked(before: AchievementStats, after: AchievementStats): AchievementStatus[] {
  const was = new Set(evaluateAchievements(before).filter((a) => a.unlocked).map((a) => a.id));
  return evaluateAchievements(after).filter((a) => a.unlocked && !was.has(a.id));
}
