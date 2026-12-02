// Test-only helper (not a test file itself): answers one LessonQuiz exercise of any type the way a
// learner would, right or wrong, so screen tests do not each re-implement the quiz's controls.
import { fireEvent, screen } from '@testing-library/react-native';

import { sentences as allSentences } from '@/mocks/sentences';
import type { Exercise, LanguageCode, Vocabulary } from '@/types';
import { isolate, isolateLtr } from '@/utils/bidi';
import { sentenceTokens } from '@/utils/exercises';
import { meaningOf } from '@/utils/meaning';

interface DriveOptions {
  words: Vocabulary[];
  correct: boolean;
  source?: LanguageCode | null;
}

const isolateIn = (language: LanguageCode, text: string) => (language === 'ar' ? isolate(text) : isolateLtr(text));

export async function answerExercise(exercise: Exercise, { words, correct, source = null }: DriveOptions): Promise<void> {
  const byId = new Map(words.map((word) => [word.id, word]));

  if (exercise.type === 'write') {
    const word = byId.get(exercise.subjectId)!;
    await fireEvent.changeText(await screen.findByLabelText('Your answer'), correct ? word.term : 'xxxxxxxx');
    await fireEvent.press(screen.getByRole('button', { name: 'Check' }));
    return;
  }

  if (exercise.type === 'order') {
    const sentence = allSentences.find((s) => s.id === exercise.subjectId)!;
    // The tiles as dealt are never in order, so pressing them as they come is always wrong.
    const order = correct ? sentenceTokens(sentence.text) : exercise.tiles!;
    for (const token of order) {
      const [tile] = await screen.findAllByRole('button', { name: `Add: ${isolateIn(sentence.targetLanguage, token)}` });
      await fireEvent.press(tile!);
    }
    await fireEvent.press(screen.getByRole('button', { name: 'Check' }));
    return;
  }

  const id = correct ? exercise.answer : exercise.options.find((option) => option !== exercise.answer)!;
  const word = byId.get(id)!;
  const text = exercise.type === 'multiple-choice' ? meaningOf(word, source) : isolateIn(word.targetLanguage, word.term);
  await fireEvent.press(await screen.findByRole('button', { name: `Option: ${text}` }));
}
