import { languages } from '@/mocks/languages';
import { lessons } from '@/mocks/lessons';
import { sentences } from '@/mocks/sentences';
import { vocabulary } from '@/mocks/vocabulary';

import { buildExercises } from './exercises';
import { validateLessonContent } from './content';
import type { Exercise, Lesson, Vocabulary } from '@/types';

const targets = languages.filter((l) => l.roles.includes('target')).map((l) => l.code);

describe('validateLessonContent against the whole bundled course', () => {
  it.each(targets)('%s: every lesson bundle is consistent', (code) => {
    for (const lesson of lessons.filter((l) => l.targetLanguage === code)) {
      const words = vocabulary.filter((w) => w.lessonId === lesson.id);
      const own = sentences.filter((s) => s.lessonId === lesson.id);
      const issues = validateLessonContent(lesson, words, buildExercises(lesson.id, words, own), own);
      expect(issues).toEqual([]);
    }
  });
});

describe('validateLessonContent rejects malformed bundles', () => {
  const lesson = lessons.find((l) => l.id === 'de-a1-1')!;
  const words = vocabulary.filter((w) => w.lessonId === 'de-a1-1');
  const exercises: Exercise[] = buildExercises('de-a1-1', words);

  it('a broken exercise: foreign option, subject and answer', () => {
    const bad: Exercise[] = [{ ...exercises[0]!, options: ['ghost', exercises[0]!.answer], answer: 'ghost', subjectId: 'ghost' }];
    const issues = validateLessonContent(lesson, words, bad);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.some((i) => i.message.includes('option "ghost"'))).toBe(true);
    expect(issues.some((i) => i.message.includes('answer "ghost"'))).toBe(true);
    expect(issues.some((i) => i.message.includes('subjectId "ghost"'))).toBe(true);
  });

  it('a word of another language does not pass', () => {
    const spanishWord = { ...words[0]!, id: 'spa-x', targetLanguage: 'es' } as Vocabulary;
    const issues = validateLessonContent(lesson, [...words, spanishWord], []);
    expect(issues.some((i) => i.message.includes('does not match the lesson language'))).toBe(true);
  });

  it('duplicate word ids fail', () => {
    const issues = validateLessonContent(lesson, [words[0]!, words[0]!], []);
    expect(issues.some((i) => i.message.includes('duplicate word id'))).toBe(true);
  });

  it('an answer outside the options fails even when the word exists', () => {
    const bad: Exercise[] = [{ ...exercises[0]!, options: exercises[0]!.options.filter((o) => o !== exercises[0]!.answer) }];
    const issues = validateLessonContent(lesson, words, bad);
    expect(issues.some((i) => i.message.includes('is not among the options'))).toBe(true);
  });

  it('missing lesson fields surface as issues', () => {
    const broken = { ...lesson, title: { ar: 'فقط عربي' } } as unknown as Lesson;
    const issues = validateLessonContent(broken, words, exercises);
    expect(issues.some((i) => i.path.includes('title') && i.message.includes('"en"'))).toBe(true);
  });
});

describe('validateLessonContent checks write and order exercises', () => {
  const lesson = lessons.find((l) => l.id === 'de-a1-1')!;
  const words = vocabulary.filter((w) => w.lessonId === 'de-a1-1');
  const own = sentences.filter((s) => s.lessonId === 'de-a1-1');
  const exercises = buildExercises('de-a1-1', words, own);
  const order = exercises.find((e) => e.type === 'order')!;
  const write = exercises.find((e) => e.type === 'write')!;

  it('flags tiles that are not the words of the sentence', () => {
    const bad = { ...order, tiles: [...order.tiles!.slice(1), 'extra'] };
    expect(validateLessonContent(lesson, words, [bad], own)).toEqual([
      { path: `exercise ${order.id}`, message: 'tiles are not the words of the sentence' },
    ]);
  });

  it('flags two words merged into one tile, even though the letters are all there', () => {
    const tokens = [...order.tiles!].sort();
    const merged = { ...order, tiles: [`${tokens[0]} ${tokens[1]}`, ...tokens.slice(2)] };
    expect(validateLessonContent(lesson, words, [merged], own)).toEqual([
      { path: `exercise ${order.id}`, message: 'tiles are not the words of the sentence' },
    ]);
  });

  it('flags an order exercise about an unknown sentence and a write exercise about an unknown word', () => {
    expect(validateLessonContent(lesson, words, [order], [])).toContainEqual({
      path: `exercise ${order.id}`,
      message: `subjectId "${order.subjectId}" is not a sentence of this lesson`,
    });
    expect(validateLessonContent(lesson, words, [{ ...write, subjectId: 'nope', answer: 'nope' }], own)).toContainEqual({
      path: `exercise ${write.id}`,
      message: 'subjectId "nope" is not a word of this lesson',
    });
  });

  it('flags a sentence of another lesson or language and an empty meaning', () => {
    const stray = { ...own[0]!, lessonId: 'de-a1-2', targetLanguage: 'fr' as const, translations: { ar: '' } };
    const paths = validateLessonContent(lesson, words, [], [stray]).map((issue) => issue.message);
    expect(paths).toEqual([
      'lessonId is "de-a1-2", not "de-a1-1"',
      'targetLanguage "fr" does not match the lesson language "de"',
      'empty meaning',
    ]);
  });
});
