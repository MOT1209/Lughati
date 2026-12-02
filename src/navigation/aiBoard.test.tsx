import { act, fireEvent } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';
import { Text } from 'react-native';

import AiBoard from '@/app/(app)/ai/board';
import AiTutor from '@/app/(app)/ai/tutor';
import { setUiLocale } from '@/i18n';
import { AIError, registerAIGateway, type AIGateway } from '@/services/ai';
import { registerRepositories } from '@/services/repositories';
import { createMockRepositories } from '@/services/repositories/mock';
import { registerSpeechService, type SpeakCallbacks, type SpeechService } from '@/services/speech';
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
let ended: (() => void) | undefined;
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

    await act(() => ended?.());
    expect(await screen.findByText('Step 2 of 2')).toBeTruthy();
    expect(speech.speak).toHaveBeenLastCalledWith('Then an example.', 'ar', expect.anything());
    await act(() => ended?.());
    expect(await screen.findByRole('button', { name: 'From the start' })).toBeTruthy();
    expect(speech.speak).toHaveBeenCalledTimes(2);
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
