import type { ActivityDay, VocabularyReviewState } from '@/types';

import { hardestWords } from './hardWords';
import { recentDays } from './weeklyActivity';

const activity = (day: string, minutes: number): ActivityDay => ({ userId: 'u', day, minutes, xp: 0, lessonsCompleted: 0, correctAnswers: 0 });

describe('recentDays', () => {
  it('returns the seven days ending today, oldest first, with 0 for days without study', () => {
    const week = recentDays([activity('2026-11-28', 12), activity('2026-12-02', 5), activity('2026-11-20', 99)], '2026-12-02');
    expect(week.map((d) => d.day)).toEqual(['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    expect(week.map((d) => d.minutes)).toEqual([0, 0, 12, 0, 0, 0, 5]);
  });

  it('names weekdays from the calendar day (2026-12-02 is a Wednesday), across month and year ends', () => {
    expect(recentDays([], '2026-12-02').at(-1)!.weekday).toBe(3);
    expect(recentDays([], '2027-01-02').map((d) => d.day).slice(0, 2)).toEqual(['2026-12-27', '2026-12-28']);
  });

  it('ignores corrupt minutes and adds up duplicate entries for a day', () => {
    const week = recentDays([activity('2026-12-02', Number.NaN), activity('2026-12-02', -3), activity('2026-12-02', 4), activity('2026-12-02', 2)], '2026-12-02');
    expect(week.at(-1)!.minutes).toBe(6);
  });
});

const state = (wordId: string, wrongCount: number, correctCount: number): VocabularyReviewState => ({
  userId: 'u',
  targetLanguage: 'de',
  wordId,
  step: 0,
  correctCount,
  wrongCount,
  lastReviewedAt: '2026-12-01T10:00:00.000Z',
  nextReviewAt: '2026-12-02T10:00:00.000Z',
});

describe('hardestWords', () => {
  it('lists missed words only, most misses first, then the larger share of misses, then by id', () => {
    const list = hardestWords([state('a', 0, 5), state('b', 2, 8), state('c', 2, 1), state('d', 5, 0), state('e', 2, 1)]);
    expect(list.map((s) => s.wordId)).toEqual(['d', 'c', 'e', 'b']);
  });

  it('stops at the limit and treats corrupt counters as no misses', () => {
    const many = Array.from({ length: 8 }, (_, i) => state(`w${i}`, i + 1, 0));
    expect(hardestWords(many)).toHaveLength(5);
    expect(hardestWords(many, 2).map((s) => s.wordId)).toEqual(['w7', 'w6']);
    expect(hardestWords([state('x', Number.NaN, 0)])).toEqual([]);
  });
});
