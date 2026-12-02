import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { setUiLocale } from '@/i18n';
import { sentences as allSentences } from '@/mocks/sentences';
import { vocabulary } from '@/mocks/vocabulary';
import { isolate, isolateLtr } from '@/utils/bidi';
import { buildExercises, sentenceTokens } from '@/utils/exercises';

import { LessonQuiz } from './LessonQuiz';
import { answerExercise } from './LessonQuiz.testDriver';

const words = vocabulary.filter((w) => w.lessonId === 'de-a1-1');
const sentences = allSentences.filter((s) => s.lessonId === 'de-a1-1');
const exercises = buildExercises('de-a1-1', words, sentences);
const byId = new Map(words.map((w) => [w.id, w]));

beforeAll(() => setUiLocale('en'));

// Option label for a vocabulary id, depending on the exercise direction.
const optionName = (type: string, id: string) =>
  `Option: ${type === 'multiple-choice' ? byId.get(id)!.translations.ar : isolateLtr(byId.get(id)!.term)}`;

describe('LessonQuiz', () => {
  it('shows the target word first and the meaning options (multiple-choice)', async () => {
    await render(<LessonQuiz exercises={exercises} words={words} sentences={sentences} onFinish={() => {}} />);
    expect(screen.getByText(isolateLtr('Hallo'))).toBeTruthy();
    expect(screen.getByText(`Question 1 of ${exercises.length}`)).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(5); // four options + listen to the word
    expect(screen.getByRole('button', { name: 'Listen to Hallo' })).toBeTruthy();
  });

  it('does not read the answer aloud when the options are target words (translate)', async () => {
    const translate = exercises.filter((e) => e.type === 'translate');
    expect(translate.length).toBeGreaterThan(0);
    await render(<LessonQuiz exercises={translate} words={words} onFinish={() => {}} />);
    expect(screen.queryByRole('button', { name: /^Listen to / })).toBeNull();
  });

  it('gives feedback on a correct answer and locks the other options', async () => {
    await render(<LessonQuiz exercises={exercises} words={words} onFinish={() => {}} />);
    const first = exercises[0]!;
    await fireEvent.press(screen.getByRole('button', { name: optionName(first.type, first.answer) }));
    expect(screen.getByText('Correct!')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
    const wrongId = first.options.find((id) => id !== first.answer)!;
    expect(screen.getByRole('button', { name: optionName(first.type, wrongId) })).toBeDisabled();
  });

  it('announces the verdict to screen readers, not only by colour', async () => {
    await render(<LessonQuiz exercises={exercises} words={words} onFinish={() => {}} />);
    const first = exercises[0]!;
    const wrongId = first.options.find((id) => id !== first.answer)!;
    await fireEvent.press(screen.getByRole('button', { name: optionName(first.type, wrongId) }));
    expect(screen.getByRole('button', { name: `${optionName(first.type, first.answer)}. Correct answer` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${optionName(first.type, wrongId)}. Wrong answer` })).toBeTruthy();
  });

  it('shows the right answer after a wrong one', async () => {
    await render(<LessonQuiz exercises={exercises} words={words} onFinish={() => {}} />);
    const first = exercises[0]!;
    const wrongId = first.options.find((id) => id !== first.answer)!;
    await fireEvent.press(screen.getByRole('button', { name: optionName(first.type, wrongId) }));
    expect(screen.getByText('Not quite')).toBeTruthy();
    expect(screen.getByText(`Correct answer: ${byId.get(first.answer)!.translations.ar}`)).toBeTruthy();
  });

  it('reports the score after the last question once confirmed', async () => {
    const onFinish = jest.fn();
    // Capture the confirm Alert buttons so the test can accept it.
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      const confirm = buttons?.find((b) => b.text === 'Finish');
      confirm?.onPress?.();
    });
    await render(<LessonQuiz exercises={exercises} words={words} sentences={sentences} onFinish={onFinish} />);
    for (const [index, exercise] of exercises.entries()) {
      // Answer the first three correctly and the rest (every type) wrongly.
      await answerExercise(exercise, { words, correct: index < 3 });
      await fireEvent.press(screen.getByRole('button', { name: index === exercises.length - 1 ? 'Finish' : 'Next' }));
    }
    expect(alertSpy).toHaveBeenCalledTimes(1);
    // The score is not known yet (3 right fails), so the confirmation must not congratulate.
    expect(alertSpy.mock.calls[0]![0]).toBe('Finish the lesson');
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith({ correct: 3, total: exercises.length });
    alertSpy.mockRestore();
  });

  it('does not report the score when the confirmation is cancelled', async () => {
    const onFinish = jest.fn();
    // No buttons pressed: the alert stays open and the lesson is not finished.
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<LessonQuiz exercises={exercises} words={words} sentences={sentences} onFinish={onFinish} />);
    for (const [index, exercise] of exercises.entries()) {
      await answerExercise(exercise, { words, correct: true });
      await fireEvent.press(screen.getByRole('button', { name: index === exercises.length - 1 ? 'Finish' : 'Next' }));
    }
    expect(onFinish).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });
});

describe('LessonQuiz: type the word', () => {
  const writes = exercises.filter((e) => e.type === 'write');
  const word = words.find((w) => w.id === writes[0]!.subjectId)!;
  const renderWrite = () => render(<LessonQuiz exercises={writes} words={words} onFinish={() => {}} />);

  it('shows the meaning and checks only once something is typed', async () => {
    await renderWrite();
    expect(screen.getByText('Type the word for this meaning')).toBeTruthy();
    expect(screen.getByText(word.translations.ar!)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Your answer'), '   ');
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled();
  });

  it('accepts the exact word, ignoring case and punctuation', async () => {
    await renderWrite();
    await fireEvent.changeText(screen.getByLabelText('Your answer'), `  ${word.term.toUpperCase()}! `);
    await fireEvent.press(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText('Correct!')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check' })).toBeNull();
    expect(screen.getByRole('button', { name: `Listen to ${word.term}` })).toBeTruthy();
  });

  it('counts a small typo as right but shows the exact spelling', async () => {
    const onFinish = jest.fn();
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.find((b) => b.text === 'Finish')?.onPress?.());
    await render(<LessonQuiz exercises={writes.slice(0, 1)} words={words} onFinish={onFinish} />);
    await fireEvent.changeText(screen.getByLabelText('Your answer'), word.term.slice(0, -1));
    await fireEvent.press(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText('Almost! Counted as correct')).toBeTruthy();
    expect(screen.getByText(`Exact spelling: ${isolateLtr(word.term)}`)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    expect(onFinish).toHaveBeenCalledWith({ correct: 1, total: 1 });
    alertSpy.mockRestore();
  });

  it('shows the right word after a wrong one', async () => {
    await renderWrite();
    await fireEvent.changeText(screen.getByLabelText('Your answer'), 'xyz');
    await fireEvent.press(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText('Not quite')).toBeTruthy();
    expect(screen.getByText(`Correct answer: ${isolateLtr(word.term)}`)).toBeTruthy();
  });
});

describe('LessonQuiz: put the words in order', () => {
  const orders = exercises.filter((e) => e.type === 'order');
  const first = orders[0]!;
  const sentence = sentences.find((s) => s.id === first.subjectId)!;
  const tokens = sentenceTokens(sentence.text);
  const renderOrder = () => render(<LessonQuiz exercises={orders} words={words} sentences={sentences} onFinish={() => {}} />);

  it("shows the sentence's meaning and one tile per word", async () => {
    await renderOrder();
    expect(screen.getByText('Put the words in order to make this sentence')).toBeTruthy();
    expect(screen.getByText(sentence.translations.ar!)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Add: / })).toHaveLength(tokens.length);
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled();
  });

  it('moves a tile back when it is tapped in the sentence', async () => {
    await renderOrder();
    await fireEvent.press(screen.getByRole('button', { name: `Add: ${isolateLtr(tokens[0]!)}` }));
    expect(screen.getAllByRole('button', { name: /^Add: / })).toHaveLength(tokens.length - 1);
    await fireEvent.press(screen.getByRole('button', { name: `Remove: ${isolateLtr(tokens[0]!)}` }));
    expect(screen.getAllByRole('button', { name: /^Add: / })).toHaveLength(tokens.length);
  });

  it('accepts the words in order and offers to hear the sentence', async () => {
    await renderOrder();
    await answerExercise(first, { words, correct: true });
    expect(screen.getByText('Correct!')).toBeTruthy();
    expect(screen.getByRole('button', { name: `Listen to ${sentence.text}` })).toBeTruthy();
  });

  it('shows the right sentence after a wrong order', async () => {
    await renderOrder();
    await answerExercise(first, { words, correct: false });
    expect(screen.getByText('Not quite')).toBeTruthy();
    expect(screen.getByText(`Correct answer: ${isolateLtr(sentence.text)}`)).toBeTruthy();
  });
});

describe('LessonQuiz for learners of Arabic', () => {
  const arWords = vocabulary.filter((w) => w.lessonId === 'ar-a1-1');
  const arExercises = buildExercises('ar-a1-1', arWords);

  it('shows the Arabic word (RTL-isolated) and offers English meanings', async () => {
    await render(<LessonQuiz exercises={arExercises} words={arWords} onFinish={() => {}} />);
    expect(screen.getByText(isolate('مرحباً'))).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Option: Hello' })).toBeTruthy();
  });

  it('lays out Arabic sentence tiles (RTL-isolated) and accepts them in order', async () => {
    const arSentences = allSentences.filter((s) => s.lessonId === 'ar-a1-1');
    const orders = buildExercises('ar-a1-1', arWords, arSentences).filter((e) => e.type === 'order');
    await render(<LessonQuiz exercises={orders} words={arWords} sentences={arSentences} onFinish={() => {}} />);
    expect(screen.getByText('Hello, welcome to our house.')).toBeTruthy();
    expect(screen.getByRole('button', { name: `Add: ${isolate('بيتنا.')}` })).toBeTruthy();
    await answerExercise(orders[0]!, { words: arWords, correct: true });
    expect(screen.getByText('Correct!')).toBeTruthy();
  });
});
