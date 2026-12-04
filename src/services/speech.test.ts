import * as Speech from 'expo-speech';
import { AppState, type AppStateStatus } from 'react-native';

import { DeviceSpeechService, pickVoice, speechDeadlineMs, splitForSpeech, SPEECH_LANGUAGE_TAGS, SPEECH_RATE, voiceMatches, WEB_CHUNK_CHARS } from './speech';

const speak = Speech.speak as jest.Mock;
const voices = Speech.getAvailableVoicesAsync as jest.Mock;

beforeEach(() => {
  speak.mockClear();
  (Speech.stop as jest.Mock).mockClear();
  // Every utterance arms a deadline: fake timers keep one a test never ends from outliving it.
  jest.useFakeTimers();
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

/** Options of the n-th Speech.speak call. */
const optionsOf = (call = 0): Speech.SpeechOptions => speak.mock.calls[call]![1];

describe('voiceMatches', () => {
  it('compares the primary language subtag, whatever the separator or region', () => {
    expect(voiceMatches('de-DE', 'de')).toBe(true);
    expect(voiceMatches('de_AT', 'de')).toBe(true);
    expect(voiceMatches('AR', 'ar')).toBe(true);
    expect(voiceMatches('en-US', 'es')).toBe(false);
    expect(voiceMatches('fr', 'fr')).toBe(true);
  });
});

describe('DeviceSpeechService', () => {
  it('speaks in the language tag of the word at the learner rate', () => {
    new DeviceSpeechService().speak('Hallo', 'de');
    expect(speak).toHaveBeenCalledWith('Hallo', expect.objectContaining({ language: 'de-DE', rate: SPEECH_RATE }));
  });

  it('has a tag for every course language', () => {
    expect(Object.keys(SPEECH_LANGUAGE_TAGS).sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'tr']);
  });

  it('ends an utterance once, also when the engine reports both done and stopped', () => {
    const onEnd = jest.fn();
    new DeviceSpeechService().speak('Hallo', 'de', { onEnd });
    optionsOf().onDone?.();
    optionsOf().onStopped?.();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith('done');
  });

  it('ends the previous word when a new one starts or speech is stopped', () => {
    const service = new DeviceSpeechService();
    const first = jest.fn();
    const second = jest.fn();
    service.speak('Hallo', 'de', { onEnd: first });
    service.speak('Danke', 'de', { onEnd: second });
    expect(first).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledWith('replaced');
    expect(second).not.toHaveBeenCalled();
    service.stop();
    expect(second).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith('stopped');
    expect(Speech.stop).toHaveBeenCalled();
  });

  it('ends the word when the engine fails', () => {
    const onEnd = jest.fn();
    new DeviceSpeechService().speak('Merhaba', 'tr', { onEnd });
    optionsOf().onError?.(new Error('no engine'));
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith('error');
  });

  it('knows which languages have a voice, and asks the device only once', async () => {
    voices.mockClear();
    voices.mockResolvedValueOnce([
      { identifier: 'a', name: 'a', quality: 'Default', language: 'de-DE' },
      { identifier: 'b', name: 'b', quality: 'Default', language: 'en_US' },
    ]);
    const service = new DeviceSpeechService();
    expect(await service.supports('de')).toBe(true);
    expect(await service.supports('en')).toBe(true);
    expect(await service.supports('tr')).toBe(false);
    expect(voices).toHaveBeenCalledTimes(1);
  });

  it('treats an empty or failing voice list as unknown, never as unsupported', async () => {
    voices.mockResolvedValueOnce([]);
    expect(await new DeviceSpeechService().supports('de')).toBeNull();
    voices.mockRejectedValueOnce(new Error('engine not ready'));
    expect(await new DeviceSpeechService().supports('de')).toBeNull();
  });

  const voice = (language: string) => ({ identifier: language, name: language, quality: 'Default', language });

  it('asks again after an unknown answer: the engine may report its voices late', async () => {
    voices.mockClear();
    voices.mockResolvedValueOnce([]).mockResolvedValueOnce([voice('de-DE')]);
    const service = new DeviceSpeechService();
    expect(await service.supports('de')).toBeNull();
    expect(await service.supports('de')).toBe(true);
    expect(voices).toHaveBeenCalledTimes(2);
  });

  it('reads the voices again when the app returns to the foreground (a voice installed meanwhile)', async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: jest.fn() };
    });
    voices.mockClear();
    voices.mockResolvedValueOnce([voice('en-US')]).mockResolvedValueOnce([voice('en-US'), voice('de-DE')]);
    const service = new DeviceSpeechService();
    expect(await service.supports('de')).toBe(false);

    listeners.forEach((listener) => listener('background'));
    expect(await service.supports('de')).toBe(false); // nothing re-read while away
    listeners.forEach((listener) => listener('active'));
    expect(await service.supports('de')).toBe(true);
    expect(voices).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe('pickVoice', () => {
  const v = (identifier: string, language: string, quality?: string) => ({ identifier, language, quality });
  it('prefers the exact regional voice, then enhanced quality', () => {
    expect(pickVoice([v('at', 'de-AT'), v('de', 'de-DE'), v('de-hq', 'de_DE', 'Enhanced')], 'de')).toBe('de-hq');
    expect(pickVoice([v('at', 'de-AT'), v('de', 'de-DE')], 'de')).toBe('de');
  });
  it('never returns a voice of another region or language (engine default is used instead)', () => {
    expect(pickVoice([v('at', 'de-AT'), v('en', 'en-US')], 'de')).toBeUndefined();
    expect(pickVoice([], 'ar')).toBeUndefined();
  });
});

describe('speech and the app lifecycle', () => {
  it('stops talking when the app goes to the background', () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: jest.fn() };
    });
    const service = new DeviceSpeechService();
    const onEnd = jest.fn();
    service.speak('Hallo', 'de', { onEnd });
    (Speech.stop as jest.Mock).mockClear();
    listeners.forEach((listener) => listener('background'));
    expect(Speech.stop).toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
    // An interruption, never a natural end: a sequence (the board lesson) must not move on.
    expect(onEnd).toHaveBeenCalledWith('stopped');
    spy.mockRestore();
  });
});

// docs/STABILIZATION_AUDIT.md W1: Chrome stops a long utterance after ~15 s without an end event.
describe('long text and engines that never report the end', () => {
  const LONG =
    'Im Deutschen ändert sich der Artikel im Akkusativ nur beim Maskulinum: der Hund wird zu den Hund. ' +
    'Bei femininen und neutralen Nomen bleibt der Artikel gleich, zum Beispiel die Katze und das Kind. ' +
    'Merke dir also: nur der wird zu den, alles andere bleibt, wie es ist, z.B. bei 3.5 Euro.';

  it('splits only text longer than a piece, at sentence ends, and keeps every word in order', () => {
    expect(splitForSpeech('  der   Hund  ')).toEqual(['der Hund']);
    expect(splitForSpeech('   ')).toEqual([]);
    const pieces = splitForSpeech(LONG);
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(WEB_CHUNK_CHARS);
    expect(pieces.join(' ')).toBe(LONG);
    expect(pieces.some((p) => p.includes('z.B. bei 3.5 Euro.'))).toBe(true);
  });

  it('splits Arabic at its own punctuation, then between words', () => {
    const arabic = 'المفعول به في الألمانية يغيّر أداة التعريف، أما المؤنث والمحايد فلا يتغيران؟ '.repeat(4);
    const pieces = splitForSpeech(arabic, 60);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(60);
    expect(pieces.join(' ')).toBe(arabic.trim());
  });

  it('on the web reads the pieces one after another and ends once, with done, after the last', () => {
    const onEnd = jest.fn();
    new DeviceSpeechService(true).speak(LONG, 'de', { onEnd });
    const count = splitForSpeech(LONG).length;
    for (let i = 0; i < count; i += 1) {
      expect(speak).toHaveBeenCalledTimes(i + 1);
      expect(onEnd).not.toHaveBeenCalled();
      optionsOf(i).onDone?.();
      optionsOf(i).onDone?.(); // a duplicate event never skips a piece
    }
    expect(speak).toHaveBeenCalledTimes(count);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith('done');
  });

  it('stops the sequence when a piece is interrupted', () => {
    const onEnd = jest.fn();
    const service = new DeviceSpeechService(true);
    service.speak(LONG, 'de', { onEnd });
    optionsOf(0).onDone?.();
    service.stop();
    optionsOf(1).onDone?.();
    expect(speak).toHaveBeenCalledTimes(2);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith('stopped');
  });

  it('native engines get the text whole', () => {
    new DeviceSpeechService(false).speak(LONG, 'de');
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak.mock.calls[0]![0]).toBe(LONG);
  });

  it('ends as an error when the engine never reports the end, instead of waiting forever', () => {
    jest.useFakeTimers();
    try {
      const onEnd = jest.fn();
      new DeviceSpeechService(false).speak('Hallo', 'de', { onEnd });
      const stopsBefore = (Speech.stop as jest.Mock).mock.calls.length;
      jest.advanceTimersByTime(speechDeadlineMs('Hallo') - 1);
      expect(onEnd).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(onEnd).toHaveBeenCalledWith('error');
      // The deadline itself stops the stuck engine (one more stop than speak() made).
      expect((Speech.stop as jest.Mock).mock.calls.length).toBe(stopsBefore + 1);
      optionsOf().onDone?.(); // a late end changes nothing
      expect(onEnd).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a slow voice is never cut off: the deadline is far above normal reading time', () => {
    // Normal speech is 12–15 characters a second; the deadline allows 4.
    expect(speechDeadlineMs('x'.repeat(WEB_CHUNK_CHARS))).toBeGreaterThanOrEqual(30_000);
  });

  it('a finished, replaced or stopped utterance leaves no deadline behind', () => {
    jest.useFakeTimers();
    try {
      const service = new DeviceSpeechService(false);
      const first = jest.fn();
      service.speak('Hallo', 'de', { onEnd: first });
      optionsOf(0).onDone?.();
      service.speak('Danke', 'de');
      service.stop();
      expect(jest.getTimerCount()).toBe(0);
      expect(first).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
