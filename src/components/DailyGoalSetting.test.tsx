import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { setUiLocale } from '@/i18n';
import { getRepositories, registerRepositories } from '@/services/repositories';
import { createMockRepositories } from '@/services/repositories/mock';
import { useAuthStore } from '@/store/authStore';
import { useLearningStore } from '@/store/learningStore';

import { DailyGoalSetting } from './DailyGoalSetting';

const session = {
  user: { id: 'u1', name: 'Sara', email: 's@e.com', sourceLanguage: 'ar', targetLanguage: 'de', joinedAt: '2026-01-01' },
  issuedAt: '2026-01-01',
} as const;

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

describe('DailyGoalSetting', () => {
  it("shows the language's current goal among the choices", async () => {
    const plan = await getRepositories().plans.get('u1', 'de');
    await render(<DailyGoalSetting />);
    expect(await screen.findByText('Minutes of study per day for German.')).toBeTruthy();
    expect(screen.getByRole('radio', { name: `${plan.dailyGoalMinutes} min` })).toBeChecked();
    for (const minutes of [5, 10, 15, 20, 30]) expect(screen.getByRole('radio', { name: `${minutes} min` })).toBeTruthy();
  });

  it('saves a new goal for the language and tells the screens to reload', async () => {
    await render(<DailyGoalSetting />);
    await act(async () => {
      await fireEvent.press(await screen.findByRole('radio', { name: '20 min' }));
    });
    expect(screen.getByRole('radio', { name: '20 min' })).toBeChecked();
    expect((await getRepositories().plans.get('u1', 'de')).dailyGoalMinutes).toBe(20);
    expect(useLearningStore.getState().progressVersion).toBe(1);
  });

  it('keeps the old goal and says so when saving fails', async () => {
    const repos = createMockRepositories();
    const before = (await repos.plans.get('u1', 'de')).dailyGoalMinutes;
    registerRepositories({
      ...repos,
      plans: {
        ...repos.plans,
        setDailyGoal: async () => {
          throw new Error('disk full');
        },
      },
    });
    await render(<DailyGoalSetting />);
    const other = before === 30 ? '5 min' : '30 min';
    await act(async () => {
      await fireEvent.press(await screen.findByRole('radio', { name: other }));
    });
    expect(screen.getByText('We could not save your daily goal.')).toBeTruthy();
    expect(screen.getByRole('radio', { name: `${before} min` })).toBeChecked();
  });

  /** A plans repository whose setDailyGoal calls wait until the test settles them, in call order. */
  const heldSaves = () => {
    const repos = createMockRepositories();
    const calls: { minutes: number; target: string; resolve: () => Promise<void>; reject: () => void }[] = [];
    registerRepositories({
      ...repos,
      plans: {
        ...repos.plans,
        setDailyGoal: (userId, language, minutes) =>
          new Promise((resolve, reject) => {
            calls.push({
              minutes,
              target: language,
              resolve: async () => resolve(await repos.plans.setDailyGoal(userId, language, minutes)),
              reject: () => reject(new Error('disk full')),
            });
          }),
      },
    });
    return { repos, calls };
  };

  it('lets only the latest choice decide what is shown when saves overlap', async () => {
    const { repos, calls } = heldSaves();
    const before = (await repos.plans.get('u1', 'de')).dailyGoalMinutes;
    const [first, second] = [5, 30].filter((m) => m !== before);
    await render(<DailyGoalSetting />);
    await act(async () => {
      await fireEvent.press(await screen.findByRole('radio', { name: `${first} min` }));
      await fireEvent.press(screen.getByRole('radio', { name: `${second} min` }));
    });
    // Saves run one at a time: the second waits for the first.
    expect(calls.map((c) => c.minutes)).toEqual([first]);
    // The first (older) save fails: the latest choice stays shown, no error yet.
    await act(async () => calls[0]!.reject());
    expect(calls.map((c) => c.minutes)).toEqual([first, second]);
    expect(screen.getByRole('radio', { name: `${second} min` })).toBeChecked();
    expect(screen.queryByText('We could not save your daily goal.')).toBeNull();
    // The latest save fails too: back to the goal that is really saved.
    await act(async () => calls[1]!.reject());
    expect(screen.getByText('We could not save your daily goal.')).toBeTruthy();
    expect(screen.getByRole('radio', { name: `${before} min` })).toBeChecked();
  });

  it('falls back to a goal an earlier overlapping save did store', async () => {
    const { repos, calls } = heldSaves();
    const before = (await repos.plans.get('u1', 'de')).dailyGoalMinutes;
    const [first, second] = [5, 30].filter((m) => m !== before);
    await render(<DailyGoalSetting />);
    await act(async () => {
      await fireEvent.press(await screen.findByRole('radio', { name: `${first} min` }));
      await fireEvent.press(screen.getByRole('radio', { name: `${second} min` }));
    });
    await act(() => calls[0]!.resolve());
    expect(screen.getByRole('radio', { name: `${second} min` })).toBeChecked();
    await act(async () => calls[1]!.reject());
    expect(screen.getByRole('radio', { name: `${first} min` })).toBeChecked();
    expect((await repos.plans.get('u1', 'de')).dailyGoalMinutes).toBe(first);
  });

  it("keeps the new language's goal when a save for the old language finishes after the switch", async () => {
    const { repos, calls } = heldSaves();
    await repos.plans.setDailyGoal('u1', 'fr', 5);
    await render(<DailyGoalSetting />);
    await act(async () => {
      await fireEvent.press(await screen.findByRole('radio', { name: '30 min' }));
    });
    await act(() => useLearningStore.setState({ profile: { source: 'ar', target: 'fr' } }));
    expect(await screen.findByText('Minutes of study per day for French.')).toBeTruthy();
    await act(() => calls[0]!.resolve());
    expect(screen.getByRole('radio', { name: '5 min' })).toBeChecked();
    expect((await repos.plans.get('u1', 'de')).dailyGoalMinutes).toBe(30);
  });

  it("falls back to the goal an earlier picker stored when this picker's save fails", async () => {
    const { repos, calls } = heldSaves();
    await render(<DailyGoalSetting />);
    await act(async () => {
      await fireEvent.press(await screen.findByRole('radio', { name: '20 min' }));
    });
    // Away and back while 20 is still being saved: the new picker loads the old goal.
    await act(() => useLearningStore.setState({ profile: { source: 'ar', target: 'fr' } }));
    await act(() => useLearningStore.setState({ profile: { source: 'ar', target: 'de' } }));
    await act(async () => {
      await fireEvent.press(await screen.findByRole('radio', { name: '30 min' }));
    });
    await act(() => calls[0]!.resolve()); // the old picker's 20 is stored
    await act(async () => calls[1]!.reject()); // the new picker's 30 fails
    expect(await screen.findByText('We could not save your daily goal.')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('radio', { name: '20 min' })).toBeChecked());
    expect((await repos.plans.get('u1', 'de')).dailyGoalMinutes).toBe(20);
  });

  it('keeps saves for the same language in order across a switch away and back', async () => {
    const { repos, calls } = heldSaves();
    await render(<DailyGoalSetting />);
    await act(async () => {
      await fireEvent.press(await screen.findByRole('radio', { name: '20 min' }));
    });
    await act(() => useLearningStore.setState({ profile: { source: 'ar', target: 'fr' } }));
    await act(() => useLearningStore.setState({ profile: { source: 'ar', target: 'de' } }));
    await act(async () => {
      await fireEvent.press(await screen.findByRole('radio', { name: '30 min' }));
    });
    // The new picker's save waits for the old picker's save of the same language.
    expect(calls.map((c) => c.minutes)).toEqual([20]);
    await act(() => calls[0]!.resolve());
    await act(() => calls[1]!.resolve());
    expect(calls.map((c) => c.minutes)).toEqual([20, 30]);
    expect((await repos.plans.get('u1', 'de')).dailyGoalMinutes).toBe(30);
  });

  it('shows nothing before a language is chosen', async () => {
    await act(() => useLearningStore.setState({ profile: null }));
    await render(<DailyGoalSetting />);
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});
