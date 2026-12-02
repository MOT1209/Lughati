import { act, fireEvent, render, screen } from '@testing-library/react-native';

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

  it('shows nothing before a language is chosen', async () => {
    await act(() => useLearningStore.setState({ profile: null }));
    await render(<DailyGoalSetting />);
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});
