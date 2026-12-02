import { ar } from '@/i18n/locales/ar';
import { en } from '@/i18n/locales/en';
import { emptySnapshot, type Snapshot } from '@/services/sync/types';
import type { ActivityDay, LessonAttempt, VocabularyReviewState } from '@/types';

import { ACHIEVEMENTS, achievementStats, evaluateAchievements, newlyUnlocked, type AchievementStats } from './achievements';

const record = (completed: string[], extra: Partial<{ totalXp: number; wordsLearned: number; minutesLearned: number }> = {}) => ({
  levelId: 'A1' as const,
  totalXp: 0,
  wordsLearned: 0,
  minutesLearned: 0,
  completedLessonIds: completed,
  dailyGoalMinutes: 10,
  ...extra,
});

const attempt = (correct: number, total: number, kind?: 'lesson' | 'practice'): LessonAttempt => ({
  id: `a-${correct}-${total}-${kind ?? 'none'}-${Math.random()}`,
  userId: 'u',
  lessonId: 'de-a1-1',
  targetLanguage: 'de',
  attemptedAt: '2026-12-01T10:00:00.000Z',
  result: { correct, total },
  completed: correct / total >= 0.7,
  ...(kind ? { kind } : {}),
});

const day = (d: string): ActivityDay => ({ userId: 'u', day: d, minutes: 5, xp: 10, lessonsCompleted: 1, correctAnswers: 5 });

const review = (wordId: string, reviewed: boolean): VocabularyReviewState => ({
  userId: 'u',
  targetLanguage: 'de',
  wordId,
  step: 1,
  correctCount: 1,
  wrongCount: 0,
  lastReviewedAt: reviewed ? '2026-12-01T10:00:00.000Z' : null,
  nextReviewAt: '2026-12-04T10:00:00.000Z',
});

const zero: AchievementStats = {
  lessonsCompleted: 0,
  perfectLessons: 0,
  wordsLearned: 0,
  totalXp: 0,
  minutesLearned: 0,
  bestStreak: 0,
  reviewedWords: 0,
  languagesLearned: 0,
};

describe('achievementStats', () => {
  it('is all zero for a new account', () => {
    expect(achievementStats(emptySnapshot(), '2026-12-02')).toEqual(zero);
  });

  it('adds up every language and reads each figure from its own source', () => {
    const snapshot: Snapshot = {
      ...emptySnapshot(),
      progress: {
        de: record(['de-a1-1', 'de-a1-2', 'de-a1-2'], { totalXp: 300, wordsLearned: 12, minutesLearned: 20 }),
        fr: record(['fr-a1-1'], { totalXp: 100, wordsLearned: 6, minutesLearned: 7 }),
        es: record([], { totalXp: 20, minutesLearned: 2 }),
      },
      // Perfect lesson runs only: practice runs and older runs without a kind are told apart.
      attempts: [attempt(17, 17), attempt(17, 17, 'lesson'), attempt(6, 6, 'practice'), attempt(16, 17, 'lesson'), attempt(0, 0)],
      activity: [day('2026-11-20'), day('2026-11-21'), day('2026-11-22'), day('2026-11-23'), day('2026-12-01'), day('2026-12-02')],
      reviews: [review('w1', true), review('w2', true), review('w2', true), review('w3', false)],
    };
    expect(achievementStats(snapshot, '2026-12-02')).toEqual({
      lessonsCompleted: 3, // a duplicated id counts once
      perfectLessons: 2,
      wordsLearned: 18,
      totalXp: 420,
      minutesLearned: 29,
      bestStreak: 4,
      reviewedWords: 2,
      languagesLearned: 2,
    });
  });

  it('ignores corrupt figures instead of counting them', () => {
    const snapshot: Snapshot = { ...emptySnapshot(), progress: { de: record([], { totalXp: Number.NaN, wordsLearned: -4 }) } };
    expect(achievementStats(snapshot, '2026-12-02')).toEqual(zero);
  });
});

describe('evaluateAchievements', () => {
  it('locks everything for a new learner and caps progress at the target', () => {
    expect(evaluateAchievements(zero).every((a) => !a.unlocked && a.current === 0)).toBe(true);
    const result = evaluateAchievements({ ...zero, lessonsCompleted: 12 });
    const byId = new Map(result.map((a) => [a.id, a]));
    expect(byId.get('first-lesson')).toMatchObject({ unlocked: true, current: 1, target: 1 });
    expect(byId.get('lessons-10')).toMatchObject({ unlocked: true, current: 10 });
    expect(byId.get('lessons-40')).toMatchObject({ unlocked: false, current: 12, target: 40 });
  });

  it('keeps the definitions in order with unique ids and a positive target', () => {
    expect(evaluateAchievements(zero).map((a) => a.id)).toEqual(ACHIEVEMENTS.map((a) => a.id));
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
    expect(ACHIEVEMENTS.every((a) => Number.isInteger(a.target) && a.target > 0)).toBe(true);
  });

  it('has a title and a description for every achievement in both languages', () => {
    for (const locale of [ar, en]) {
      const items = locale.achievements.items as Record<string, { title: string; description: string }>;
      expect(Object.keys(items).sort()).toEqual(ACHIEVEMENTS.map((a) => a.id).sort());
      for (const { title, description } of Object.values(items)) {
        expect(title.trim()).not.toBe('');
        expect(description.trim()).not.toBe('');
      }
    }
  });
});

describe('newlyUnlocked', () => {
  it('lists only what the change unlocked', () => {
    const before = { ...zero, lessonsCompleted: 9, totalXp: 480 };
    const after = { ...zero, lessonsCompleted: 10, totalXp: 520, perfectLessons: 1 };
    expect(newlyUnlocked(before, after).map((a) => a.id)).toEqual(['lessons-10', 'perfect-1', 'xp-500']);
    expect(newlyUnlocked(after, after)).toEqual([]);
  });
});
