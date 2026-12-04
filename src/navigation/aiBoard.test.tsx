import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent } from '@testing-library/react-native';
import { router, Stack } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { AppState, Text, type AppStateStatus } from 'react-native';

import AiBoard from '@/app/(app)/ai/board';
import AiTutor from '@/app/(app)/ai/tutor';
import { setUiLocale } from '@/i18n';
import { AIError, registerAIGateway, type AIGateway } from '@/services/ai';
import { registerRepositories } from '@/services/repositories';
import { createMockRepositories } from '@/services/repositories/mock';
import { createBoardRepository } from '@/features/whiteboard/repository';
import { useBoardLesson } from '@/features/whiteboard/useBoardLesson';
import { registerSpeechService, type SpeakCallbacks, type SpeechEndReason, type SpeechService } from '@/services/speech';
import { deviceStorage } from '@/services/storage';
import { useAuthStore } from '@/store/authStore';
import { useLearningStore } from '@/store/learningStore';

const SLOW = 60_000;
const session = { user: { id: 'u1', name: 'Sara', email: 'sara@example.com', sourceLanguage: 'ar', targetLanguage: 'de', joinedAt: '2026-01-01' }, issuedAt: '2026-01-01' } as const;
const LESSON = {
  title: 'Der Akkusativ',
  steps: [
    { say: 'First the article changes.', items: [{ t: 'text', x: 20, y: 20, text: 'der → den', color: 'teal' }] },
    { say: 'Then an example.', items: [{ t: 'arrow', x1: 20, y1: 90, x2: 200, y2: 90 }] },
  ],
};

// Speech that never ends on its own: a test ends the current sentence when it wants the next step.
let ended: ((reason: SpeechEndReason) => void) | undefined;
const speech: SpeechService & { speak: jest.Mock; stop: jest.Mock } = {
  supports: async () => true,
  speak: jest.fn((_text: string, _lang: string, cb?: SpeakCallbacks) => {
    ended = cb?.onEnd;
  }),
  stop: jest.fn(),
};

beforeEach(async () => {
  speech.speak.mockClear();
  speech.stop.mockClear();
  ended = undefined;
  await AsyncStorage.clear();
  registerRepositories(createMockRepositories());
  registerSpeechService(speech);
  await act(() => {
    useAuthStore.setState({ session: session as never, initialized: true });
    useLearningStore.setState({ userId: 'u1', profile: { source: 'ar', target: 'de' }, profileLoaded: true, progressVersion: 0 });
  });
  await setUiLocale('en');
});
afterEach(() => registerAIGateway(null));

function gateway(out: unknown) {
  const g: AIGateway & { call: jest.Mock } = {
    id: 'test',
    call: jest.fn(async () => {
      if (out instanceof Error) throw out;
      return out;
    }),
  };
  registerAIGateway(g);
  return g;
}

describe('Board explanation', () => {
  it('asks the tutor for a board lesson, reads each step aloud and moves on when it is read', async () => {
    const g = gateway({ board: LESSON, source: 'ai' });
    await renderRouter({ 'ai/board': AiBoard }, { initialUrl: '/ai/board?topic=Akkusativ' });
    expect(screen.getByDisplayValue('Explain “Akkusativ” with simple examples.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));

    expect(await screen.findByText('Der Akkusativ')).toBeTruthy();
    expect(g.call).toHaveBeenCalledWith('tutor', expect.objectContaining({ learningLanguage: 'de', explanationLanguage: 'ar' }), { message: 'Explain “Akkusativ” with simple examples.', format: 'board' });
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    expect(speech.speak).toHaveBeenLastCalledWith('First the article changes.', 'ar', expect.anything());

    await act(() => ended?.('done'));
    expect(await screen.findByText('Step 2 of 2')).toBeTruthy();
    expect(speech.speak).toHaveBeenLastCalledWith('Then an example.', 'ar', expect.anything());
    await act(() => ended?.('done'));
    expect(await screen.findByRole('button', { name: 'From the start' })).toBeTruthy();
    expect(speech.speak).toHaveBeenCalledTimes(2);
  }, SLOW);

  it('without a voice for the language reads nothing and lets the learner move by hand (W2)', async () => {
    registerSpeechService({ ...speech, supports: async () => false });
    gateway({ board: LESSON, source: 'ai' });
    await renderRouter({ 'ai/board': AiBoard }, { initialUrl: '/ai/board?topic=Akkusativ' });
    await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));

    expect(await screen.findByText('Der Akkusativ')).toBeTruthy();
    expect(screen.getByText('Your device has no voice for this language. Read the steps here and move with Previous and Next.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(speech.speak).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Step 2 of 2')).toBeTruthy();
    expect(screen.getByText('Then an example.')).toBeTruthy();
    expect(speech.speak).not.toHaveBeenCalled();
  }, SLOW);

  it('reads aloud when the device cannot tell whether it has a voice', async () => {
    registerSpeechService({ ...speech, supports: async () => null });
    gateway({ board: LESSON, source: 'ai' });
    await renderRouter({ 'ai/board': AiBoard }, { initialUrl: '/ai/board?topic=Akkusativ' });
    await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));
    expect(await screen.findByText('Der Akkusativ')).toBeTruthy();
    expect(speech.speak).toHaveBeenLastCalledWith('First the article changes.', 'ar', expect.anything());
    expect(screen.queryByText('Your device has no voice for this language. Read the steps here and move with Previous and Next.')).toBeNull();
  }, SLOW);

  it('lets the learner step back by hand, which stops the reading', async () => {
    gateway({ board: LESSON, source: 'ai' });
    await renderRouter({ 'ai/board': AiBoard }, { initialUrl: '/ai/board' });
    await fireEvent.changeText(screen.getByLabelText('What should be explained?'), 'Akkusativ');
    await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Next' }));
    expect(screen.getByText('Step 2 of 2')).toBeTruthy();
    expect(speech.stop).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Previous' }));
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  }, SLOW);

  it('keeps the lesson as an ordinary board the learner can open', async () => {
    gateway({ board: LESSON, source: 'ai' });
    await renderRouter({ 'ai/board': AiBoard, 'whiteboard/[id]': () => <Text>board opened</Text> }, { initialUrl: '/ai/board?topic=x' });
    await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Save to my boards' }));
    expect(await screen.findByText('board opened')).toBeTruthy();
  }, SLOW);

  it('shows the usual error when the tutor is unavailable', async () => {
    gateway(new AIError('unavailable'));
    await renderRouter({ 'ai/board': AiBoard }, { initialUrl: '/ai/board?topic=x' });
    await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(speech.speak).not.toHaveBeenCalled();
  }, SLOW);

  it('opens from the tutor with its topic', async () => {
    gateway({});
    await renderRouter({ 'ai/tutor': AiTutor, 'ai/board': AiBoard }, { initialUrl: '/ai/tutor?topic=Akkusativ' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Explain it on the board' }));
    expect(await screen.findByDisplayValue('Explain “Akkusativ” with simple examples.')).toBeTruthy();
  }, SLOW);
});

// docs/STABILIZATION_AUDIT.md S1, S2, L1, C2, U1: interruptions never advance, nothing plays hidden.
describe('Board explanation playback life cycle', () => {
  const start = async (routes: Record<string, unknown> = {}) => {
    await renderRouter({ 'ai/board': AiBoard, ...routes } as never, { initialUrl: '/ai/board?topic=x' });
    await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));
    expect(await screen.findByText('Step 1 of 2')).toBeTruthy();
    expect(speech.speak).toHaveBeenCalledTimes(1);
  };

  it.each<SpeechEndReason>(['stopped', 'replaced'])('an interruption (%s) pauses on the same step and never moves on', async (reason) => {
    gateway({ board: LESSON, source: 'ai' });
    await start();
    speech.stop.mockClear();
    await act(() => ended?.(reason));
    // The sentence has ended: the lesson must not stop the shared voice (another screen may be talking).
    expect(speech.stop).not.toHaveBeenCalled();
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(speech.speak).toHaveBeenCalledTimes(1);
    // Only the learner resumes, from the same step.
    await fireEvent.press(screen.getByRole('button', { name: 'Play' }));
    expect(speech.speak).toHaveBeenCalledTimes(2);
    expect(speech.speak).toHaveBeenLastCalledWith('First the article changes.', 'ar', expect.anything());
  }, SLOW);

  it('a speech failure pauses, says so and keeps the step', async () => {
    gateway({ board: LESSON, source: 'ai' });
    await start();
    await act(() => ended?.('error'));
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    expect(screen.getByText(/could not read this step aloud/)).toBeTruthy();
    expect(speech.speak).toHaveBeenCalledTimes(1);
  }, SLOW);

  it('the app going to the background pauses and stops the voice; coming back does not resume', async () => {
    // AppState is already a jest mock (react-native's jest setup): read the listeners from its calls.
    const subscribe = AppState.addEventListener as unknown as jest.Mock;
    const before = subscribe.mock.calls.length;
    gateway({ board: LESSON, source: 'ai' });
    await start();
    const listeners = subscribe.mock.calls.slice(before).filter((c) => c[0] === 'change').map((c) => c[1] as (s: AppStateStatus) => void);
    expect(listeners.length).toBeGreaterThan(0);
    speech.stop.mockClear();
    await act(() => listeners.forEach((l) => l('background')));
    expect(speech.stop).toHaveBeenCalled();
    // The device service reports the stop it caused: still an interruption.
    await act(() => ended?.('stopped'));
    await act(() => listeners.forEach((l) => l('active')));
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(speech.speak).toHaveBeenCalledTimes(1);
  }, SLOW);

  it('a stale end of an earlier sentence is ignored', async () => {
    gateway({ board: LESSON, source: 'ai' });
    await start();
    const first = ended;
    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Play' }));
    expect(speech.speak).toHaveBeenLastCalledWith('Then an example.', 'ar', expect.anything());
    await act(() => first?.('done'));
    expect(screen.getByText('Step 2 of 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  }, SLOW);

  it('an answer that arrives after the learner left the screen never plays', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    registerAIGateway({ id: 'late', call: jest.fn(() => new Promise((r) => (resolve = r))) });
    await renderRouter({ _layout: () => <Stack />, 'ai/board': AiBoard, settings: () => <Text>other screen</Text> }, { initialUrl: '/ai/board?topic=x' });
    await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));
    await act(() => router.push('/settings'));
    expect(await screen.findByText('other screen')).toBeTruthy();
    await act(async () => resolve({ board: LESSON, source: 'ai' }));
    expect(speech.speak).not.toHaveBeenCalled();
  }, SLOW);

  it('an answer that arrives while the app is inactive (call, notification centre) is shown paused', async () => {
    gateway({ board: LESSON, source: 'ai' });
    const app = AppState as unknown as { currentState: string };
    const before = app.currentState;
    await renderRouter({ 'ai/board': AiBoard }, { initialUrl: '/ai/board?topic=x' });
    app.currentState = 'inactive';
    try {
      await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));
      expect(await screen.findByText('Step 1 of 2')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
      expect(speech.speak).not.toHaveBeenCalled();
    } finally {
      app.currentState = before;
    }
  }, SLOW);

  it('leaving the screen while it plays pauses it, and coming back does not resume', async () => {
    gateway({ board: LESSON, source: 'ai' });
    await renderRouter({ _layout: () => <Stack />, 'ai/board': AiBoard, settings: () => <Text>other screen</Text> }, { initialUrl: '/ai/board?topic=x' });
    await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));
    expect(await screen.findByText('Step 1 of 2')).toBeTruthy();
    await act(() => router.push('/settings'));
    expect(await screen.findByText('other screen')).toBeTruthy();
    expect(speech.stop).toHaveBeenCalled();
    // Even a natural end that arrives right after leaving must not move the lesson on.
    await act(() => ended?.('done'));
    await act(() => router.back());
    expect(await screen.findByRole('button', { name: 'Play' })).toBeTruthy();
    expect(speech.speak).toHaveBeenCalledTimes(1);
  }, SLOW);

  it('cannot save while a new answer is on its way, and a failed new answer keeps the lesson', async () => {
    gateway({ board: LESSON, source: 'ai' });
    await start();
    let reject: (e: unknown) => void = () => undefined;
    registerAIGateway({ id: 'slow', call: jest.fn(() => new Promise((_r, j) => (reject = j))) });
    await fireEvent.press(screen.getByRole('button', { name: 'Explain on the board' }));
    expect(screen.getByRole('button', { name: 'Save to my boards' })).toBeDisabled();
    await act(async () => reject(new AIError('unavailable')));
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByText('Der Akkusativ')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save to my boards' })).toBeEnabled();
  }, SLOW);

  it('saving keeps every stroke of the lesson and its title', async () => {
    gateway({ board: LESSON, source: 'ai' });
    await start({ 'whiteboard/[id]': () => <Text>board opened</Text> });
    await fireEvent.press(screen.getByRole('button', { name: 'Save to my boards' }));
    expect(await screen.findByText('board opened')).toBeTruthy();
    const repo = createBoardRepository(deviceStorage, 'u1');
    const boards = await repo.list();
    expect(boards).toHaveLength(1);
    const saved = await repo.get(boards[0]!.id);
    // One text stroke (step 1) + an arrow as a line and two head strokes (step 2).
    expect(saved?.strokes.map((s) => s.kind)).toEqual(['text', 'line', 'line', 'line']);
    expect(saved?.title).toBe('Der Akkusativ');
  }, SLOW);

  it('two saves in the same moment store one board', async () => {
    gateway({ board: LESSON, source: 'ai' });
    let api: ReturnType<typeof useBoardLesson> | null = null;
    function Probe() {
      api = useBoardLesson({ learningLanguage: 'de', explanationLanguage: 'ar', level: 'A1', weakTopics: [] } as never, 'ar');
      return <Text>{api.lesson ? 'loaded' : 'empty'}</Text>;
    }
    await renderRouter({ probe: Probe }, { initialUrl: '/probe' });
    await act(async () => void (await api!.explain('x')));
    expect(screen.getByText('loaded')).toBeTruthy();
    const store = jest.fn(async () => 'id');
    let results: (string | null)[] = [];
    await act(async () => {
      results = await Promise.all([api!.save(store), api!.save(store)]);
    });
    expect(store).toHaveBeenCalledTimes(1);
    expect(results.sort()).toEqual(['id', null].sort());
  }, SLOW);

  it('pausing on the last step resumes that step; only a lesson read to its end starts over', async () => {
    gateway({ board: LESSON, source: 'ai' });
    await start();
    await act(() => ended?.('done'));
    expect(await screen.findByText('Step 2 of 2')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Pause' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Play' }));
    expect(speech.speak).toHaveBeenLastCalledWith('Then an example.', 'ar', expect.anything());
    await act(() => ended?.('done'));
    await fireEvent.press(await screen.findByRole('button', { name: 'From the start' }));
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    expect(speech.speak).toHaveBeenLastCalledWith('First the article changes.', 'ar', expect.anything());
  }, SLOW);
});
