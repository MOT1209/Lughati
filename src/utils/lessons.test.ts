import { languages } from '@/mocks/languages';
import { lessons } from '@/mocks/lessons';
import { levels } from '@/mocks/levels';
import { sentences } from '@/mocks/sentences';
import { arabicMeanings, vocabulary } from '@/mocks/vocabulary';
import type { Exercise, Progress } from '@/types';

import { isolate, isolateLtr } from './bidi';
import { isolateTerm, meaningLanguage, meaningOf } from './meaning';
import { buildExercises, buildListeningExercises, joinTokens, OPTIONS_PER_EXERCISE, sentenceTokens, WRITE_PER_LESSON } from './exercises';
import { answer, initialSession, isFinished, next } from './lessonSession';
import {
  applyLessonCompletion,
  isPassed,
  lessonXp,
  MAX_RUN_MINUTES,
  PASS_RATIO,
  studyMinutesOf,
  XP_LESSON_BONUS,
  XP_PER_CORRECT_ANSWER,
} from './progression';

describe('studyMinutesOf', () => {
  it('rounds the real run time to whole minutes, at least 1 and at most MAX_RUN_MINUTES', () => {
    expect(studyMinutesOf(2 * 60_000)).toBe(2);
    expect(studyMinutesOf(100_000)).toBe(2);
    expect(studyMinutesOf(10_000)).toBe(1);
    expect(studyMinutesOf(-5)).toBe(1);
    expect(studyMinutesOf(5 * 60 * 60_000)).toBe(MAX_RUN_MINUTES);
  });
});

const wordsOf = (lessonId: string) => vocabulary.filter((w) => w.lessonId === lessonId);
const targets = languages.filter((l) => l.roles.includes('target')).map((l) => l.code);

describe('vocabulary data', () => {
  it.each(lessons.map((l) => l.id))('%s has enough distinct words with Arabic meanings', (id) => {
    const words = wordsOf(id);
    expect(words.length).toBeGreaterThanOrEqual(OPTIONS_PER_EXERCISE);
    expect(new Set(words.map((w) => w.term)).size).toBe(words.length);
    expect(new Set(words.map((w) => meaningOf(w))).size).toBe(words.length);
    for (const word of words) {
      expect(meaningOf(word).trim()).toBeTruthy();
      expect(word.targetLanguage).toBe(lessons.find((l) => l.id === id)!.targetLanguage);
    }
  });

  it.each(['a1', 'a2'] as const)('every language has the same %s shape: 10 lessons of 6 items matching the Arabic meanings', (level) => {
    expect(arabicMeanings[level]).toHaveLength(10);
    for (const code of targets) {
      for (const [index, meanings] of arabicMeanings[level].entries()) {
        expect(meanings).toHaveLength(6);
        const words = wordsOf(`${code}-${level}-${index + 1}`);
        // The Arabic course lists the Arabic words themselves; everyone else lists Arabic meanings.
        expect(words.map((w) => (code === 'ar' ? w.term : (w.translations.ar ?? '')))).toEqual(meanings);
      }
    }
  });

  it('every language has 10 A1 and 10 A2 lessons, A1 taken first', () => {
    for (const code of targets) {
      const own = lessons.filter((l) => l.targetLanguage === code);
      expect(own.filter((l) => l.levelId === 'A1')).toHaveLength(10);
      expect(own.filter((l) => l.levelId === 'A2')).toHaveLength(10);
    }
  });

  it('within a lesson, meanings are distinct in every source language (no two identical options)', () => {
    for (const lesson of lessons) {
      const words = wordsOf(lesson.id);
      for (const source of targets.filter((code) => code !== lesson.targetLanguage)) {
        const meanings = words.map((w) => meaningOf(w, source));
        expect({ lesson: lesson.id, source, distinct: new Set(meanings).size }).toEqual({ lesson: lesson.id, source, distinct: words.length });
      }
    }
  });

  it('every target language has vocabulary for every lesson, and ids are unique', () => {
    for (const code of targets) {
      for (const lesson of lessons.filter((l) => l.targetLanguage === code)) {
        expect(wordsOf(lesson.id).length).toBeGreaterThan(0);
      }
    }
    expect(new Set(vocabulary.map((w) => w.id)).size).toBe(vocabulary.length);
  });
});

describe('meaning language', () => {
  it('shows Arabic meanings to everyone except learners of Arabic, who get English', () => {
    expect(meaningLanguage('de')).toBe('ar');
    expect(meaningLanguage('ar')).toBe('en');
    expect(meaningOf(wordsOf('ar-a1-1')[0]!)).toBe('Hello');
    expect(meaningOf(wordsOf('de-a1-1')[0]!)).toBe('مرحباً');
  });

  it("uses the learner's own language when one is chosen", () => {
    expect(meaningLanguage('de', 'es')).toBe('es');
    expect(meaningOf(wordsOf('de-a1-1')[0]!, 'es')).toBe('Hola');
    expect(meaningOf(wordsOf('ar-a1-1')[0]!, 'tr')).toBe('Merhaba');
    // Own language equal to the learned one cannot give a meaning: fall back.
    expect(meaningLanguage('de', 'de')).toBe('ar');
    expect(meaningOf(wordsOf('de-a1-1')[0]!, 'de')).toBe('مرحباً');
  });

  it('gives every word a meaning in every other course language', () => {
    const codes = ['ar', 'de', 'en', 'es', 'fr', 'tr'] as const;
    for (const word of vocabulary) {
      for (const code of codes) {
        if (code === word.targetLanguage) expect(word.translations[code]).toBeUndefined();
        else expect(word.translations[code]?.trim()).toBeTruthy();
      }
    }
  });

  it('isolates Arabic words as RTL and other target words as LTR', () => {
    expect(isolateTerm(wordsOf('ar-a1-1')[0]!)).toBe(isolate('مرحباً'));
    expect(isolateTerm(wordsOf('de-a1-1')[0]!)).toBe(isolateLtr('Hallo'));
  });

  it('the Arabic course is built from the English course meanings in the same order', () => {
    const english = wordsOf('en-a1-5').map((w) => w.term);
    expect(wordsOf('ar-a1-5').map((w) => w.translations.en)).toEqual(english);
  });
});

const isChoice = (e: Exercise) => e.type === 'multiple-choice' || e.type === 'translate';

describe('buildExercises', () => {
  const words = wordsOf('de-a1-1');
  const exercises = buildExercises('de-a1-1', words);
  const choices = exercises.filter(isChoice);

  it('asks every word twice (meaning, then word), then WRITE_PER_LESSON words to type', () => {
    expect(exercises).toHaveLength(words.length * 2 + WRITE_PER_LESSON);
    expect(exercises.filter((e) => e.type === 'multiple-choice')).toHaveLength(words.length);
    expect(exercises.filter((e) => e.type === 'translate')).toHaveLength(words.length);
    expect(exercises.map((e) => e.type)).toEqual([
      ...words.map(() => 'multiple-choice'),
      ...words.map(() => 'translate'),
      ...Array.from({ length: WRITE_PER_LESSON }, () => 'write'),
    ]);
  });

  it('every choice exercise offers distinct options that contain the answer', () => {
    for (const exercise of choices) {
      expect(exercise.options).toHaveLength(OPTIONS_PER_EXERCISE);
      expect(new Set(exercise.options).size).toBe(OPTIONS_PER_EXERCISE);
      expect(exercise.options).toContain(exercise.answer);
      expect(exercise.answer).toBe(exercise.subjectId);
    }
  });

  it('is deterministic and does not always put the answer first', () => {
    expect(buildExercises('de-a1-1', words)).toEqual(exercises);
    expect(new Set(choices.map((e) => e.options.indexOf(e.answer))).size).toBeGreaterThan(1);
  });

  it('does not give the answer away by its position or by fixed neighbours', () => {
    const all = lessons.flatMap((lesson) => buildExercises(lesson.id, wordsOf(lesson.id))).filter(isChoice);
    const positions = all.map((e) => e.options.indexOf(e.answer));
    // Not the old cyclic pattern (index % 4) …
    const cyclic = all.every((e) => {
      const index = Number(e.id.split('-').pop()) - 1;
      return e.options.indexOf(e.answer) === (index + (e.type === 'translate' ? 2 : 0)) % OPTIONS_PER_EXERCISE;
    });
    expect(cyclic).toBe(false);
    // … and every position is used often enough that guessing one is no strategy.
    for (let position = 0; position < OPTIONS_PER_EXERCISE; position += 1) {
      const share = positions.filter((p) => p === position).length / all.length;
      expect(share).toBeGreaterThan(0.15);
      expect(share).toBeLessThan(0.35);
    }
    // Distractors are not always the next words in the list.
    const neighbours = all.filter((e) => {
      const ids = wordsOf(e.lessonId).map((w) => w.id);
      const at = ids.indexOf(e.answer);
      const next = Array.from({ length: OPTIONS_PER_EXERCISE - 1 }, (_, step) => ids[(at + step + 1) % ids.length]);
      return e.options.filter((id) => id !== e.answer).every((id) => next.includes(id));
    });
    expect(neighbours.length).toBeLessThan(all.length / 2);
  });

  it('has unique ids and returns nothing when there are too few words', () => {
    expect(new Set(exercises.map((e) => e.id)).size).toBe(exercises.length);
    expect(buildExercises('x', words.slice(0, 3))).toEqual([]);
  });
});

describe('write and order exercises', () => {
  const words = wordsOf('de-a1-1');
  const lessonSentences = sentences.filter((sentence) => sentence.lessonId === 'de-a1-1');

  it('asks distinct lesson words to be typed, deterministically, with no options', () => {
    const writes = buildExercises('de-a1-1', words).filter((e) => e.type === 'write');
    expect(writes).toHaveLength(WRITE_PER_LESSON);
    expect(new Set(writes.map((e) => e.subjectId)).size).toBe(WRITE_PER_LESSON);
    for (const exercise of writes) {
      expect(words.map((w) => w.id)).toContain(exercise.subjectId);
      expect(exercise.answer).toBe(exercise.subjectId);
      expect(exercise.options).toEqual([]);
    }
    // Not always the same words in every lesson.
    const picks = lessons
      .filter((l) => l.targetLanguage === 'de')
      .map((l) => buildExercises(l.id, wordsOf(l.id)).filter((e) => e.type === 'write').map((e) => e.subjectId.split('-w')[1]).join());
    expect(new Set(picks).size).toBeGreaterThan(1);
  });

  it('never asks learners of Arabic to type (no Arabic keyboard assumed)', () => {
    expect(buildExercises('ar-a1-1', wordsOf('ar-a1-1')).some((e) => e.type === 'write')).toBe(false);
  });

  it('turns every sentence into an order exercise whose tiles are its shuffled words', () => {
    const orders = buildExercises('de-a1-1', words, lessonSentences).filter((e) => e.type === 'order');
    expect(orders.map((e) => e.subjectId)).toEqual(lessonSentences.map((s) => s.id));
    for (const exercise of orders) {
      const tokens = sentenceTokens(lessonSentences.find((s) => s.id === exercise.subjectId)!.text);
      expect([...exercise.tiles!].sort()).toEqual([...tokens].sort());
      expect(joinTokens(exercise.tiles!)).not.toBe(joinTokens(tokens));
      expect(exercise.answer).toBe(exercise.subjectId);
    }
    expect(buildExercises('de-a1-1', words, lessonSentences)).toEqual(buildExercises('de-a1-1', words, lessonSentences));
  });

  it('never hands out a sentence already in order, in any lesson', () => {
    for (const lesson of lessons) {
      const own = sentences.filter((s) => s.lessonId === lesson.id);
      for (const exercise of buildExercises(lesson.id, wordsOf(lesson.id), own).filter((e) => e.type === 'order')) {
        const sentence = own.find((s) => s.id === exercise.subjectId)!;
        expect(joinTokens(exercise.tiles!)).not.toBe(sentence.text);
      }
    }
  });

  it('keeps lone punctuation on the word before it', () => {
    expect(sentenceTokens("Je m'appelle Ali, et toi ?")).toEqual(['Je', "m'appelle", 'Ali,', 'et', 'toi ?']);
    expect(joinTokens(sentenceTokens("Je m'appelle Ali, et toi ?"))).toBe("Je m'appelle Ali, et toi ?");
    expect(sentenceTokens('  two   spaces ')).toEqual(['two', 'spaces']);
  });
});

describe('buildListeningExercises', () => {
  const words = wordsOf('de-a1-1');
  const exercises = buildListeningExercises('de-a1-1', words);

  it('asks every word once, by ear, with distinct options that contain the answer', () => {
    expect(exercises).toHaveLength(words.length);
    expect(exercises.map((e) => e.subjectId)).toEqual(words.map((w) => w.id));
    for (const exercise of exercises) {
      expect(exercise.type).toBe('listen');
      expect(exercise.options).toHaveLength(OPTIONS_PER_EXERCISE);
      expect(new Set(exercise.options).size).toBe(OPTIONS_PER_EXERCISE);
      expect(exercise.options).toContain(exercise.answer);
    }
  });

  it('is deterministic, varies the answer position and has its own ids', () => {
    expect(buildListeningExercises('de-a1-1', words)).toEqual(exercises);
    const all = lessons.flatMap((lesson) => buildListeningExercises(lesson.id, wordsOf(lesson.id)));
    expect(new Set(all.map((e) => e.options.indexOf(e.answer))).size).toBe(OPTIONS_PER_EXERCISE);
    const quizIds = new Set(buildExercises('de-a1-1', words).map((e) => e.id));
    expect(exercises.every((e) => !quizIds.has(e.id))).toBe(true);
  });

  it('returns nothing when there are too few words', () => {
    expect(buildListeningExercises('x', words.slice(0, 3))).toEqual([]);
  });
});

describe('lesson session', () => {
  const exercise = buildExercises('de-a1-1', wordsOf('de-a1-1'))[0]!;
  const wrong = exercise.options.find((id) => id !== exercise.answer)!;

  it('counts a correct answer and locks the exercise', () => {
    const done = answer(initialSession, exercise, exercise.answer);
    expect(done).toMatchObject({ selected: exercise.answer, correct: 1 });
    expect(answer(done, exercise, wrong)).toBe(done); // second tap ignored
  });

  it('does not count a wrong answer', () => {
    expect(answer(initialSession, exercise, wrong).correct).toBe(0);
  });

  it('next clears the selection and finishes after the last exercise', () => {
    const moved = next(answer(initialSession, exercise, wrong));
    expect(moved).toMatchObject({ index: 1, selected: null });
    expect(isFinished(moved, 2)).toBe(false);
    expect(isFinished(next(moved), 2)).toBe(true);
  });
});

describe('applyLessonCompletion', () => {
  const german = lessons.filter((l) => l.targetLanguage === 'de');
  const base: Progress = {
    userId: 'u1',
    targetLanguage: 'de',
    levelId: 'A1',
    completedLessonIds: [],
    currentLessonId: 'de-a1-1',
    levelProgress: 0,
    totalXp: 100,
    wordsLearned: 10,
    minutesLearned: 20,
  };
  const perfect = { correct: 12, total: 12 };
  const complete = (progress: Progress, id: string, result = perfect) =>
    applyLessonCompletion(progress, german.find((l) => l.id === id)!, german, levels, result, 6, 3);

  it('marks the lesson done, moves to the next one and updates counters', () => {
    const after = complete(base, 'de-a1-1');
    expect(after.completedLessonIds).toEqual(['de-a1-1']);
    expect(after.currentLessonId).toBe('de-a1-2');
    expect(after.levelId).toBe('A1');
    expect(after.levelProgress).toBeCloseTo(0.1, 2);
    expect(after.totalXp).toBe(100 + 12 * XP_PER_CORRECT_ANSWER + XP_LESSON_BONUS);
    expect(after.wordsLearned).toBe(16);
    expect(after.minutesLearned).toBe(20 + 3);
  });

  it('raises the level to A2 and moves on to its first lesson when the last A1 lesson is done', () => {
    const almost = { ...base, completedLessonIds: german.slice(0, 9).map((l) => l.id), currentLessonId: 'de-a1-10' };
    const after = complete(almost, 'de-a1-10');
    expect(after.levelId).toBe('A2');
    expect(after.currentLessonId).toBe('de-a2-1');
    expect(after.levelProgress).toBe(0);
  });

  it('counts A2 progress on its own lessons, and clears the current lesson once A2 is done', () => {
    const a1 = german.filter((l) => l.levelId === 'A1').map((l) => l.id);
    const a2 = german.filter((l) => l.levelId === 'A2').map((l) => l.id);
    const atA2 = { ...base, levelId: 'A2' as const, completedLessonIds: a1, currentLessonId: 'de-a2-1' };
    const first = complete(atA2, 'de-a2-1');
    expect(first.currentLessonId).toBe('de-a2-2');
    expect(first.levelProgress).toBeCloseTo(0.1, 2);

    const almost = { ...atA2, completedLessonIds: [...a1, ...a2.slice(0, 9)], currentLessonId: 'de-a2-10' };
    const done = complete(almost, 'de-a2-10');
    expect(done.levelId).toBe('B1');
    expect(done.currentLessonId).toBeNull(); // no B1 lessons exist yet
    expect(done.levelProgress).toBe(0);
  });

  it('an A2 lesson taken early does not raise the level or become current before A1 is done', () => {
    const after = complete(base, 'de-a2-1');
    expect(after.completedLessonIds).toContain('de-a2-1');
    expect(after.levelId).toBe('A1');
    expect(after.currentLessonId).toBe('de-a1-1');
  });

  it('is structurally idempotent on replay: no new words, XP still counts', () => {
    const once = complete(base, 'de-a1-1');
    const twice = complete(once, 'de-a1-1', { correct: 9, total: 10 });
    expect(twice.completedLessonIds).toEqual(once.completedLessonIds);
    expect(twice.currentLessonId).toBe(once.currentLessonId);
    expect(twice.wordsLearned).toBe(once.wordsLearned);
    expect(twice.totalXp).toBe(once.totalXp + 9 * XP_PER_CORRECT_ANSWER + XP_LESSON_BONUS);
  });

  it('does not complete the lesson below the pass mark, but still counts XP (no bonus) and minutes', () => {
    const after = complete(base, 'de-a1-1', { correct: 0, total: 12 });
    expect(after.completedLessonIds).toEqual([]);
    expect(after.currentLessonId).toBe('de-a1-1');
    expect(after.levelProgress).toBe(0);
    expect(after.wordsLearned).toBe(base.wordsLearned);
    expect(after.totalXp).toBe(base.totalXp);
    expect(after.minutesLearned).toBe(20 + 3);

    const close = complete(base, 'de-a1-1', { correct: 8, total: 12 }); // 67%
    expect(close.completedLessonIds).toEqual([]);
    expect(close.totalXp).toBe(base.totalXp + 8 * XP_PER_CORRECT_ANSWER);
  });

  it('a failed run never raises the level, even on the last lesson of the level', () => {
    const almost = { ...base, completedLessonIds: german.slice(0, 9).map((l) => l.id), currentLessonId: 'de-a1-10' };
    const after = complete(almost, 'de-a1-10', { correct: 3, total: 12 });
    expect(after.levelId).toBe('A1');
    expect(after.currentLessonId).toBe('de-a1-10');
  });

  it('a failed replay keeps an already completed lesson completed', () => {
    const once = complete(base, 'de-a1-1');
    const failed = complete(once, 'de-a1-1', { correct: 1, total: 12 });
    expect(failed.completedLessonIds).toEqual(['de-a1-1']);
    expect(failed.currentLessonId).toBe('de-a1-2');
    expect(failed.totalXp).toBe(once.totalXp + XP_PER_CORRECT_ANSWER);
  });
});

describe('pass mark', () => {
  it('passes at exactly PASS_RATIO and gives the bonus only on a pass', () => {
    expect(PASS_RATIO).toBe(0.7);
    expect(isPassed({ correct: 7, total: 10 })).toBe(true);
    expect(isPassed({ correct: 8, total: 12 })).toBe(false);
    expect(isPassed({ correct: 9, total: 12 })).toBe(true);
    expect(isPassed({ correct: 0, total: 0 })).toBe(false);
    expect(lessonXp({ correct: 9, total: 12 })).toBe(9 * XP_PER_CORRECT_ANSWER + XP_LESSON_BONUS);
    expect(lessonXp({ correct: 8, total: 12 })).toBe(8 * XP_PER_CORRECT_ANSWER);
  });
});
