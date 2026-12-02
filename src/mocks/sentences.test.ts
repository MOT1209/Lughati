import { lessons } from '@/mocks/lessons';
import { sentenceTokens, MIN_ORDER_TOKENS } from '@/utils/exercises';

import { sentenceCourses, sentences } from './sentences';

describe('lesson sentences', () => {
  it('give every lesson of every language two sentences, in the same shape as Arabic', () => {
    for (const level of ['a1', 'a2'] as const) {
      const arabic = sentenceCourses[level].ar;
      for (const [code, lists] of Object.entries(sentenceCourses[level])) {
        expect([code, lists.length]).toEqual([code, arabic.length]);
        lists.forEach((list, index) => expect([code, index, list.length]).toEqual([code, index, 2]));
      }
    }
    for (const lesson of lessons) {
      expect([lesson.id, sentences.filter((s) => s.lessonId === lesson.id).length]).toEqual([lesson.id, 2]);
    }
  });

  it('are long enough to order, unique within their language, and carry every other meaning', () => {
    const seen = new Set<string>();
    for (const sentence of sentences) {
      expect([sentence.id, sentenceTokens(sentence.text).length >= MIN_ORDER_TOKENS]).toEqual([sentence.id, true]);
      const key = `${sentence.targetLanguage}:${sentence.text}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      expect(Object.keys(sentence.translations)).toHaveLength(5);
      expect(sentence.translations[sentence.targetLanguage]).toBeUndefined();
      for (const meaning of Object.values(sentence.translations)) expect(meaning!.trim()).not.toBe('');
    }
  });

  it('end with sentence punctuation and have no doubled spaces', () => {
    for (const sentence of sentences) {
      expect([sentence.id, /[.?!؟]$/.test(sentence.text)]).toEqual([sentence.id, true]);
      expect(sentence.text).toBe(sentence.text.trim().replace(/\s+/g, ' '));
    }
  });
});
