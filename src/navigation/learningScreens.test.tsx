import { act, fireEvent } from '@testing-library/react-native';
import { router, Tabs, type Href } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';

import HomeScreen from '@/app/(app)/(tabs)/home';
import LearnScreen from '@/app/(app)/(tabs)/learn';
import ProgressScreen from '@/app/(app)/(tabs)/progress';
import ReviewScreen from '@/app/(app)/(tabs)/review';
import LessonScreen from '@/app/(app)/lesson/[id]';
import { setUiLocale } from '@/i18n';
import { getRepositories, registerRepositories } from '@/services/repositories';
import { createMockRepositories } from '@/services/repositories/mock';
import { getSpeechService, registerSpeechService } from '@/services/speech';
import { useAuthStore } from '@/store/authStore';
import { useLearningStore } from '@/store/learningStore';
import type { VocabularyReviewState } from '@/types';
import { isolateLtr } from '@/utils/bidi';

// Integration tests through renderRouter are slow on loaded/slow machines
// (documented in docs/PHASE_1_AUDIT.md §12); give them a generous budget.
const SLOW_TEST_TIMEOUT = 60_000;

const session = {
  user: { id: 'u1', name: 'Sara', email: 's@e.com', sourceLanguage: 'ar', targetLanguage: 'de', joinedAt: '2026-01-01' },
  issuedAt: '2026-01-01',
} as const;

const dueState: VocabularyReviewState = {
  userId: 'u1',
  targetLanguage: 'de',
  wordId: 'de-a1-1-w1', // "Hallo" / meaning "مرحباً"
  step: 0,
  correctCount: 0,
  wrongCount: 0,
  lastReviewedAt: null,
  nextReviewAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(async () => {
  registerRepositories(createMockRepositories());
  await act(() => {
    useAuthStore.setState({ session: session as never, initialized: true });
    useLearningStore.setState({ userId: 'u1', profile: { source: 'ar', target: 'de' }, profileLoaded: true, progressVersion: 0 });
  });
  await setUiLocale('en');
});

afterEach(async () =>
  await act(() => {
    useAuthStore.setState({ session: null });
    useLearningStore.setState({ userId: null, profile: null, profileLoaded: false, progressVersion: 0 });
  }),
);

describe('Home screen', () => {
  it('renders the current lesson meta and daily goal from data, not raw keys', async () => {
    await renderRouter({ home: HomeScreen }, { initialUrl: '/home' });
    expect(await screen.findByText('Hello, Sara')).toBeTruthy();
    expect(screen.getByText('A1 · 8 min')).toBeTruthy(); // lessonMeta, not "home.lessonMeta"
    expect(screen.getByText('0 of 15 minutes')).toBeTruthy();
    expect(screen.queryByText('home.lessonMeta')).toBeNull();
  }, SLOW_TEST_TIMEOUT);

  it('surfaces the top recommendation with localized copy and a way to act on it', async () => {
    const repos = createMockRepositories();
    registerRepositories({ ...repos, reviews: { ...repos.reviews, getDue: async () => [] } });
    await renderRouter({ home: HomeScreen }, { initialUrl: '/home' });

    expect(await screen.findByText('Recommended for you')).toBeTruthy();
    expect(screen.getByText('You have 15 minutes left to reach today’s goal.')).toBeTruthy();
    expect(screen.queryByText('home.recDailyGoal')).toBeNull();
  }, SLOW_TEST_TIMEOUT);

  it('shows the hero: streak, current language with a change action, and the daily goal ring', async () => {
    const router = await renderRouter({ home: HomeScreen, 'language-selection': () => null }, { initialUrl: '/home' });
    expect(await screen.findByLabelText('Day streak: no days yet')).toBeTruthy();
    expect(screen.getByText('German')).toBeTruthy();
    expect(screen.getByText('Lesson 1 of 10')).toBeTruthy();
    const goal = screen.getByRole('progressbar', { name: 'Daily goal' });
    expect(goal.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 0 });

    await fireEvent.press(screen.getByRole('button', { name: 'Change language' }));
    expect(router.getPathname()).toBe('/language-selection');
  }, SLOW_TEST_TIMEOUT);

  it('opens the current lesson from the recommendation row', async () => {
    const repos = createMockRepositories();
    registerRepositories({ ...repos, reviews: { ...repos.reviews, getDue: async () => [] } });
    const router = await renderRouter({ home: HomeScreen, 'lesson/[id]': () => null }, { initialUrl: '/home' });

    const row = await screen.findByRole('button', { name: /^Recommended for you: / });
    await fireEvent.press(row);
    expect(router.getPathname()).toBe('/lesson/de-a1-1');
  }, SLOW_TEST_TIMEOUT);

  it('opens the current lesson from the gold continue button', async () => {
    const router = await renderRouter({ home: HomeScreen, 'lesson/[id]': () => null }, { initialUrl: '/home' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Continue learning' }));
    expect(router.getPathname()).toBe('/lesson/de-a1-1');
  }, SLOW_TEST_TIMEOUT);
});

describe('Learn screen hero', () => {
  it('shows the course path with the count of finished lessons and the level progress', async () => {
    const repos = createMockRepositories();
    await repos.progress.completeLesson('u1', 'de-a1-1', { correct: 12, total: 12 });
    registerRepositories(repos);
    await renderRouter({ learn: LearnScreen }, { initialUrl: '/learn' });

    expect(await screen.findByText('German lessons')).toBeTruthy();
    expect(screen.getByLabelText('1 / 10')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Level progress' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Greetings and politeness, Completed' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Introducing yourself, Current lesson' })).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);
});

describe('Progress screen', () => {
  it('shows the real level name and current lesson', async () => {
    await renderRouter({ progress: ProgressScreen }, { initialUrl: '/progress' });
    expect(await screen.findByText('Level Beginner')).toBeTruthy();
    expect(screen.getByText('Current lesson')).toBeTruthy();
    expect(screen.getByText('Greetings and politeness')).toBeTruthy();
    expect(screen.getByText('Lessons completed')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it("charts the last 7 days and opens a day's minutes on tap", async () => {
    await getRepositories().progress.completeLesson('u1', 'de-a1-1', { correct: 12, total: 17 }, { minutes: 7 });
    await renderRouter({ progress: ProgressScreen }, { initialUrl: '/progress' });
    expect(await screen.findByText('Last 7 days')).toBeTruthy();
    expect(screen.getByText(/7 minutes in total · 1 active day/)).toBeTruthy();
    // Today is selected by default; the bars are buttons that announce their day and minutes.
    expect(screen.getByText('Today: 7 minutes')).toBeTruthy();
    const bars = screen.getAllByRole('button', { name: /: (no study|\d+ minutes?)$/ });
    expect(bars).toHaveLength(7);
    await fireEvent.press(bars[0]!);
    expect(screen.getAllByText(/: no study$/).length).toBeGreaterThan(0);
  }, SLOW_TEST_TIMEOUT);

  it('lists the hardest words from review, with meaning and counts', async () => {
    const repos = getRepositories();
    for (const outcome of ['again', 'again', 'good'] as const) await repos.reviews.recordReview('u1', 'de', 'de-a1-1-w3', outcome);
    await repos.reviews.recordReview('u1', 'de', 'de-a1-1-w1', 'again');
    await repos.reviews.recordReview('u1', 'de', 'de-a1-1-w2', 'good');
    await renderRouter({ progress: ProgressScreen }, { initialUrl: '/progress' });
    expect(await screen.findByText('Your hardest words')).toBeTruthy();
    const rows = screen.getAllByLabelText(/ wrong · \d+ right$/);
    expect(rows.map((row) => row.props.accessibilityLabel)).toEqual(['Danke: شكراً. 2 wrong · 1 right', 'Hallo: مرحباً. 1 wrong · 0 right']);
  }, SLOW_TEST_TIMEOUT);

  it('invites a review when no word has been missed yet', async () => {
    await renderRouter({ progress: ProgressScreen }, { initialUrl: '/progress' });
    expect(await screen.findByText('Review your words: the ones you miss will show up here.')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it('lists the achievements, all locked with their progress for a new learner', async () => {
    await renderRouter({ progress: ProgressScreen }, { initialUrl: '/progress' });
    expect(await screen.findByText('Achievements')).toBeTruthy();
    expect(screen.getByText('0 of 16 unlocked')).toBeTruthy();
    expect(screen.getByLabelText('First step. Complete your first lesson. 0 / 1')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it('unlocks achievements from recorded learning', async () => {
    await getRepositories().progress.completeLesson('u1', 'de-a1-1', { correct: 17, total: 17 }, { minutes: 3 });
    await renderRouter({ progress: ProgressScreen }, { initialUrl: '/progress' });
    expect(await screen.findByText('2 of 16 unlocked')).toBeTruthy();
    expect(screen.getByLabelText('First step. Complete your first lesson. Unlocked')).toBeTruthy();
    expect(screen.getByLabelText('Flawless. Finish a lesson with every answer right. Unlocked')).toBeTruthy();
    expect(screen.getByLabelText('Ten lessons. Complete 10 lessons. 1 / 10')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);
});

describe('Review outcome buttons', () => {
  it('tell when the word comes back for each outcome, from the one scheduler', async () => {
    const repos = createMockRepositories();
    registerRepositories({ ...repos, reviews: { ...repos.reviews, getDue: async () => [dueState] } });
    await renderRouter({ review: ReviewScreen }, { initialUrl: '/review' });

    await fireEvent.press(await screen.findByRole('button', { name: 'Show meaning' }));
    // step 0: again -> now, difficult stays on rung 0 (1 day), good -> 1 day, easy jumps to rung 1 (3 days)
    expect(screen.getByRole('button', { name: 'Again, Now' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Difficult, in 1 day' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Good, in 1 day' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Easy, in 3 days' })).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);
});

describe('Review screen', () => {
  it('reviews a due word, records the outcome and schedules the next review', async () => {
    const repos = createMockRepositories();
    registerRepositories({ ...repos, reviews: { ...repos.reviews, getDue: async () => [dueState] } });
    await renderRouter({ review: ReviewScreen }, { initialUrl: '/review' });

    expect(await screen.findByText(isolateLtr('Hallo'))).toBeTruthy();
    expect(screen.getByText('1 of 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Listen to Hallo' })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Show meaning' }));
    expect(screen.getByText('مرحباً')).toBeTruthy();

    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: /^Good, / }));
    });
    expect(await screen.findByText(/^Next review:/)).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    expect(await screen.findByText('Review session complete')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it("shows review dates as the learner's local day, also just after midnight", async () => {
    // 00:30 on 17 Oct in Riyadh (tests run in UTC+3) is still 16 Oct in UTC.
    const repos = createMockRepositories({ now: () => new Date('2026-10-16T21:30:00Z') });
    registerRepositories({ ...repos, reviews: { ...repos.reviews, getDue: async () => [dueState] } });
    await renderRouter({ review: ReviewScreen }, { initialUrl: '/review' });

    await fireEvent.press(await screen.findByRole('button', { name: 'Show meaning' }));
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: /^Good, / }));
    });
    expect(await screen.findByText('Last reviewed: 2026-10-17')).toBeTruthy();
    expect(screen.getByText('Next review: 2026-10-18')).toBeTruthy(); // step 0 + "good" = 1 day
  }, SLOW_TEST_TIMEOUT);

  it('shows an empty state when nothing is due', async () => {
    const repos = createMockRepositories();
    registerRepositories({ ...repos, reviews: { ...repos.reviews, getDue: async () => [] } });
    await renderRouter({ review: ReviewScreen }, { initialUrl: '/review' });
    expect(await screen.findByText('Nothing to review right now')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  // Real tabs, as in the app: switching tabs keeps the review screen mounted.
  // Expo Router 58 renders only the screens a tab layout declares (as the app's (tabs)/_layout does).
  const tabRoutes = {
    _layout: () => (
      <Tabs>
        <Tabs.Screen name="review" />
        <Tabs.Screen name="other" />
      </Tabs>
    ),
    review: ReviewScreen,
    other: () => null,
  };

  it('re-reads the due words when the tab comes back into view', async () => {
    // Tabs stay mounted: words that fell due (or were added by a lesson) while the learner was
    // elsewhere must show up when they return, not only after an app restart.
    let due: VocabularyReviewState[] = [];
    const repos = createMockRepositories();
    registerRepositories({ ...repos, reviews: { ...repos.reviews, getDue: async () => due } });
    await renderRouter(tabRoutes, { initialUrl: '/review' });
    expect(await screen.findByText('Nothing to review right now')).toBeTruthy();

    // 'other' is a mock route local to this test file, not a real project route.
    await act(() => router.navigate('/other' as Href));
    due = [dueState];
    await act(() => router.navigate('/review'));
    expect(await screen.findByText(isolateLtr('Hallo'))).toBeTruthy();
    expect(screen.getByText('1 of 1')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it('starts a fresh session after a finished one when the tab is shown again', async () => {
    let due: VocabularyReviewState[] = [dueState];
    const repos = createMockRepositories();
    registerRepositories({ ...repos, reviews: { ...repos.reviews, getDue: async () => due } });
    await renderRouter(tabRoutes, { initialUrl: '/review' });

    await fireEvent.press(await screen.findByRole('button', { name: 'Show meaning' }));
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: /^Again, / }));
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Finish' }));
    expect(await screen.findByText('Review session complete')).toBeTruthy();

    // "Again" makes the word due immediately: coming back offers it again from the start.
    // 'other' is a mock route local to this test file, not a real project route.
    await act(() => router.navigate('/other' as Href));
    due = [{ ...dueState, wordId: 'de-a1-1-w2' }];
    await act(() => router.navigate('/review'));
    expect(await screen.findByRole('button', { name: 'Show meaning' })).toBeTruthy();
    expect(screen.queryByText('Review session complete')).toBeNull();
    expect(screen.getByText('1 of 1')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it('asks for a language instead of guessing when there is no session', async () => {
    await act(() => {
      useAuthStore.setState({ session: null });
    });
    await renderRouter({ review: ReviewScreen }, { initialUrl: '/review' });
    expect(await screen.findByText('Choose what you want to learn before reviewing.')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);
});

describe('Lesson practice entry', () => {
  const routes = { 'lesson/[id]': LessonScreen };

  it('offers a listen button for every word of the lesson', async () => {
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-1' });
    expect(await screen.findByRole('button', { name: 'Listen to Hallo' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Listen to / })).toHaveLength(6);
  }, SLOW_TEST_TIMEOUT);

  it('offers the matching practice and opens it', async () => {
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-1' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Play matching practice' }));
    expect(await screen.findByText('What does this word mean?')).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it('opens the listening practice, whose run is an attempt, not a completion', async () => {
    const repos = createMockRepositories();
    registerRepositories(repos);
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-1' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Listening practice' }));
    expect(await screen.findByText('Listen and pick the word you hear')).toBeTruthy();

    for (let i = 0; i < 6; i += 1) {
      await fireEvent.press(screen.getByRole('button', { name: 'Listen' }));
      await fireEvent.press(screen.getAllByRole('button', { name: /^Option: / })[0]!);
      await act(async () => {
        await fireEvent.press(screen.getByRole('button', { name: i === 5 ? 'Finish' : 'Next' }));
      });
    }
    expect(await screen.findByText('Listening practice complete')).toBeTruthy();
    const attempts = await repos.progress.getAttempts('u1', 'de');
    expect(attempts).toEqual([expect.objectContaining({ lessonId: 'de-a1-1', completed: false, kind: 'practice', result: expect.objectContaining({ total: 6 }) })]);
    expect((await repos.progress.get('u1', 'de'))?.completedLessonIds ?? []).not.toContain('de-a1-1');

    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('button', { name: 'Listening practice' })).toBeTruthy();
  }, SLOW_TEST_TIMEOUT);

  it('hides the listening practice and the listen buttons when the device has no voice for the language', async () => {
    const original = getSpeechService();
    registerSpeechService({ supports: async () => false, speak: () => {}, stop: () => {} });
    try {
      await renderRouter(routes, { initialUrl: '/lesson/de-a1-1' });
      await screen.findByRole('button', { name: 'Play matching practice' });
      await act(async () => {});
      expect(screen.queryByRole('button', { name: 'Listening practice' })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Listen to / })).toBeNull();
    } finally {
      registerSpeechService(original);
    }
  }, SLOW_TEST_TIMEOUT);

  it('hides the practice when the lesson has too few words', async () => {
    const repos = createMockRepositories();
    registerRepositories({
      ...repos,
      lessons: {
        ...repos.lessons,
        getVocabulary: async (lessonId) => (await repos.lessons.getVocabulary(lessonId)).slice(0, 1),
      },
    });
    await renderRouter(routes, { initialUrl: '/lesson/de-a1-1' });
    await screen.findByText(isolateLtr('Hallo'));
    expect(screen.queryByRole('button', { name: 'Play matching practice' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Listening practice' })).toBeNull();
  }, SLOW_TEST_TIMEOUT);
});
