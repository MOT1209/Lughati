import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { router, Stack } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';

import LearnScreen from '@/app/(app)/(tabs)/learn';
import LessonScreen from '@/app/(app)/lesson/[id]';
import { setUiLocale } from '@/i18n';
import { answerExercise } from '@/components/LessonQuiz.testDriver';
import { sentences } from '@/mocks/sentences';
import { vocabulary } from '@/mocks/vocabulary';
import { getRepositories, registerRepositories } from '@/services/repositories';
import { createMockRepositories } from '@/services/repositories/mock';
import { useLearningStore } from '@/store/learningStore';
import { isolateLtr } from '@/utils/bidi';
import { buildExercises } from '@/utils/exercises';

const sentencesOf = (lessonId: string) => sentences.filter((s) => s.lessonId === lessonId);
// de-a1-3: 6 words twice, 3 to type, 2 sentences to order.
const QUIZ_LENGTH = 17;

const routes = {
  'learn': LearnScreen,
  'lesson/[id]': LessonScreen,
};

// Integration tests through renderRouter are slow on loaded/slow machines
// (documented in docs/PHASE_1_AUDIT.md §12); give them a generous budget.
const SLOW_TEST_TIMEOUT = 60_000;

beforeEach(async () => {
  // The quiz asks for confirmation before finishing; auto-accept it in these tests.
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    const confirm = buttons?.find((b) => b.text === 'Finish');
    confirm?.onPress?.();
  });
  registerRepositories(createMockRepositories());
  useLearningStore.setState({ userId: '', profile: { source: 'ar', target: 'de' }, profileLoaded: true, progressVersion: 0 });
  await setUiLocale('en');
});

afterEach(() => jest.restoreAllMocks());

describe('Learn screen', () => {
  it('lists the lessons of the current language with their status', async () => {
    await renderRouter({ learn: LearnScreen }, { initialUrl: '/learn' });
    expect(await screen.findAllByRole('button')).toHaveLength(20); // 10 A1 + 10 A2
    // Lessons are grouped under a header per level, in course order.
    const headers = screen.getAllByRole('header').map((h) => h.props.children);
    expect(headers).toEqual(expect.arrayContaining(['A1 · Beginner', 'A2 · Elementary']));
    expect(headers.indexOf('A1 · Beginner')).toBeLessThan(headers.indexOf('A2 · Elementary'));
    expect(screen.getByRole('button', { name: 'Days of the week, Not started' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Feelings and descriptions, Not started' })).toBeTruthy();
    // A new learner starts at the first lesson with nothing completed.
    expect(screen.getByRole('button', { name: 'Greetings and politeness, Current lesson' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Introducing yourself, Not started' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Numbers, Not started' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Getting around, Not started' })).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it('shows an empty state for a language without lessons', async () => {
    const repos = createMockRepositories();
    registerRepositories({ ...repos, lessons: { ...repos.lessons, getByLanguage: async () => [] } });
    await renderRouter({ learn: LearnScreen }, { initialUrl: '/learn' });
    expect(await screen.findByText('There are no lessons for this language yet.')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);
});

describe('Lesson screen', () => {
  it('shows the lesson words, then runs the quiz, saves progress and shows a summary', async () => {
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-3' });
    expect(await screen.findByText(isolateLtr('eins'))).toBeTruthy();

    const words = vocabulary.filter((w) => w.lessonId === 'de-a1-3');
    const exercises = buildExercises('de-a1-3', words, sentencesOf('de-a1-3'));
    expect(new Set(exercises.map((e) => e.type))).toEqual(new Set(['multiple-choice', 'translate', 'write', 'order']));

    await fireEvent.press(screen.getByRole('button', { name: 'Start exercises' }));
    for (const [index, exercise] of exercises.entries()) {
      await answerExercise(exercise, { words, correct: true });
      await act(async () => {
        await fireEvent.press(screen.getByRole('button', { name: index === exercises.length - 1 ? 'Finish' : 'Next' }));
      });
    }

    expect(await screen.findByText('Well done! Lesson complete')).toBeTruthy();
    expect(screen.getByText(`You got ${exercises.length} of ${exercises.length} right`)).toBeTruthy();
    const progress = await getRepositories().progress.get('', 'de');
    expect(progress?.completedLessonIds).toContain('de-a1-3');
    expect(useLearningStore.getState().progressVersion).toBe(1);
  }, SLOW_TEST_TIMEOUT);

  it('celebrates the daily goal and the achievements a run unlocked', async () => {
    const repos = createMockRepositories();
    let planReads = 0;
    registerRepositories({
      ...repos,
      plans: {
        ...repos.plans,
        // A 5-minute goal that this run completes: 0 minutes before it, 5 after.
        get: async (userId, language) => {
          planReads += 1;
          return { ...(await repos.plans.get(userId, language)), dailyGoalMinutes: 5, minutesToday: planReads === 1 ? 0 : 5 };
        },
      },
    });
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-3' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Start exercises' }));
    const words = vocabulary.filter((w) => w.lessonId === 'de-a1-3');
    const exercises = buildExercises('de-a1-3', words, sentencesOf('de-a1-3'));
    for (const [index, exercise] of exercises.entries()) {
      await answerExercise(exercise, { words, correct: true });
      await act(async () => {
        await fireEvent.press(screen.getByRole('button', { name: index === exercises.length - 1 ? 'Finish' : 'Next' }));
      });
    }
    expect(await screen.findByText('Daily goal reached. Well done!')).toBeTruthy();
    expect(screen.getByText('New achievement: First step')).toBeTruthy();
    expect(screen.getByText('New achievement: Flawless')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it('still saves and shows the summary when achievements cannot be read', async () => {
    const repos = createMockRepositories();
    registerRepositories({
      ...repos,
      snapshots: {
        ...repos.snapshots,
        exportSnapshot: async () => {
          throw new Error('corrupt');
        },
      },
    });
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-3' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Start exercises' }));
    const words = vocabulary.filter((w) => w.lessonId === 'de-a1-3');
    const exercises = buildExercises('de-a1-3', words, sentencesOf('de-a1-3'));
    for (const [index, exercise] of exercises.entries()) {
      await answerExercise(exercise, { words, correct: true });
      await act(async () => {
        await fireEvent.press(screen.getByRole('button', { name: index === exercises.length - 1 ? 'Finish' : 'Next' }));
      });
    }
    expect(await screen.findByText('Well done! Lesson complete')).toBeTruthy();
    expect(screen.queryByText(/^New achievement/)).toBeNull();
    expect((await getRepositories().progress.get('', 'de'))?.completedLessonIds).toContain('de-a1-3');
  }, SLOW_TEST_TIMEOUT);

  it('saves and shows the summary even when reading achievements never finishes', async () => {
    const repos = createMockRepositories();
    registerRepositories({ ...repos, snapshots: { ...repos.snapshots, exportSnapshot: () => new Promise(() => {}) } });
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-3' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Start exercises' }));
    const words = vocabulary.filter((w) => w.lessonId === 'de-a1-3');
    const exercises = buildExercises('de-a1-3', words, sentencesOf('de-a1-3'));
    for (const [index, exercise] of exercises.entries()) {
      await answerExercise(exercise, { words, correct: true });
      await act(async () => {
        await fireEvent.press(screen.getByRole('button', { name: index === exercises.length - 1 ? 'Finish' : 'Next' }));
      });
    }
    // Shown at once: nothing is awaited between the last answer and the save, or before the summary.
    expect(await screen.findByText('Well done! Lesson complete')).toBeTruthy();
    expect((await getRepositories().progress.get('', 'de'))?.completedLessonIds).toContain('de-a1-3');
  }, SLOW_TEST_TIMEOUT);

  it('keeps the quiz and offers a retry when saving fails', async () => {
    const repos = createMockRepositories();
    let attempts = 0;
    registerRepositories({
      ...repos,
      progress: {
        ...repos.progress,
        completeLesson: async (...args) => {
          attempts += 1;
          if (attempts === 1) throw new Error('disk full');
          return repos.progress.completeLesson(...args);
        },
      },
    });
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-3' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Start exercises' }));

    const words = vocabulary.filter((w) => w.lessonId === 'de-a1-3');
    const exercises = buildExercises('de-a1-3', words, sentencesOf('de-a1-3'));
    for (const [index, exercise] of exercises.entries()) {
      await answerExercise(exercise, { words, correct: true });
      await act(async () => {
        await fireEvent.press(screen.getByRole('button', { name: index === exercises.length - 1 ? 'Finish' : 'Next' }));
      });
    }

    expect(await screen.findByText('We could not save your progress.')).toBeTruthy();
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    });
    await waitFor(() => expect(screen.getByText('Well done! Lesson complete')).toBeTruthy());
    expect(attempts).toBe(2);
  }, SLOW_TEST_TIMEOUT);

  it('below the pass mark the lesson stays unfinished and can be retried', async () => {
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-3' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Start exercises' }));

    const words = vocabulary.filter((w) => w.lessonId === 'de-a1-3');
    const exercises = buildExercises('de-a1-3', words, sentencesOf('de-a1-3'));
    // Wrong on every question, whatever its type.
    for (const [index, exercise] of exercises.entries()) {
      await answerExercise(exercise, { words, correct: false });
      await act(async () => {
        await fireEvent.press(screen.getByRole('button', { name: index === exercises.length - 1 ? 'Finish' : 'Next' }));
      });
    }

    expect(await screen.findByText('Not passed yet')).toBeTruthy();
    expect(screen.getByText(`You got 0 of ${exercises.length} right`)).toBeTruthy();
    expect(screen.getByText('You need 70% correct answers to complete the lesson. Give it another go.')).toBeTruthy();
    expect(screen.getByText('You earned 0 XP')).toBeTruthy();
    const progress = await getRepositories().progress.get('', 'de');
    expect(progress?.completedLessonIds).not.toContain('de-a1-3');

    await fireEvent.press(screen.getByRole('button', { name: 'Retry the lesson' }));
    expect(await screen.findByText(`Question 1 of ${QUIZ_LENGTH}`)).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it('asks before leaving an unfinished quiz, and leaves only when confirmed', async () => {
    const buttons: { text?: string; onPress?: () => void }[][] = [];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, options) => {
      buttons.push((options ?? []) as { text?: string; onPress?: () => void }[]);
    });
    await renderRouter({ _layout: () => <Stack />, ...routes }, { initialUrl: '/learn' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Numbers, Not started' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Start exercises' }));
    expect(await screen.findByText(`Question 1 of ${QUIZ_LENGTH}`)).toBeTruthy();

    await act(() => router.back());
    expect(alert).toHaveBeenCalledWith('Leave the quiz?', expect.any(String), expect.any(Array));
    expect(screen.getByText(`Question 1 of ${QUIZ_LENGTH}`)).toBeTruthy(); // still on the quiz

    await act(() => buttons[0]!.find((b) => b.text === 'Keep going')?.onPress?.());
    expect(screen.getByText(`Question 1 of ${QUIZ_LENGTH}`)).toBeTruthy();

    await act(() => router.back());
    await act(async () => buttons[1]!.find((b) => b.text === 'Leave')!.onPress!());
    expect(await screen.findByRole('button', { name: 'Numbers, Not started' })).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it('leaves the lesson intro without asking', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderRouter({ _layout: () => <Stack />, ...routes }, { initialUrl: '/learn' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Numbers, Not started' }));
    expect(await screen.findByRole('button', { name: 'Start exercises' })).toBeTruthy();

    await act(() => router.back());
    expect(await screen.findByRole('button', { name: 'Numbers, Not started' })).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
  }, SLOW_TEST_TIMEOUT);

  it("shows meanings in the learner's own language", async () => {
    useLearningStore.setState({ profile: { source: 'es', target: 'de' } });
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-1' });
    expect(await screen.findByText(isolateLtr('Hallo'))).toBeTruthy();
    expect(screen.getByText('Hola')).toBeTruthy();
    expect(screen.queryByText('مرحباً')).toBeNull();
  }, SLOW_TEST_TIMEOUT);

  it('shows a not-found state for an unknown lesson', async () => {
    await renderRouter(routes, { initialUrl: '/lesson/nope' });
    expect(await screen.findByText('We could not find this lesson.')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);
});
