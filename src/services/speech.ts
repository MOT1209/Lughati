import * as Speech from 'expo-speech';
import { AppState, Platform } from 'react-native';

import type { LanguageCode } from '@/types';

/** BCP 47 tags handed to the device's text-to-speech engine, one per course language. */
export const SPEECH_LANGUAGE_TAGS: Record<LanguageCode, string> = {
  ar: 'ar',
  de: 'de-DE',
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  tr: 'tr-TR',
};

/** Slightly slower than normal: the learner hears a word they do not know yet. */
export const SPEECH_RATE = 0.85;

/**
 * Why an utterance ended. Only `done` means it was read to the end; anything else is an
 * interruption (stop(), the app went to the background, another utterance replaced it) or an
 * engine failure, and a caller that plays a sequence must not move on after it.
 */
export type SpeechEndReason = 'done' | 'stopped' | 'replaced' | 'error';

export interface SpeakCallbacks {
  /** Called exactly once when this utterance ends, with the reason. */
  onEnd?: (reason: SpeechEndReason) => void;
}

/**
 * Pronunciation seam. Screens call getSpeechService() and never import expo-speech, so tests
 * (and a recorded-audio implementation later) register their own service.
 */
export interface SpeechService {
  /** True/false when the device reports its voices; null when it cannot tell (show the control). */
  supports(language: LanguageCode): Promise<boolean | null>;
  /** Speaks `text` in `language`, stopping whatever was being spoken before. */
  speak(text: string, language: LanguageCode, callbacks?: SpeakCallbacks): void;
  stop(): void;
}

/** "de-DE", "de_DE" and "de" all name German: compare the primary language subtag only. */
export function voiceMatches(voiceLanguage: string, language: LanguageCode): boolean {
  return voiceLanguage.toLowerCase().split(/[-_]/)[0] === language;
}

/** Longest piece handed to a web engine at once: about 10 s of speech, under Chrome's ~15 s cut-off. */
export const WEB_CHUNK_CHARS = 120;

/**
 * Splits text into pieces of at most `max` characters for the engine: at sentence ends first,
 * then at commas, then between words (a single word longer than `max` stays whole). Short pieces
 * are joined again so that the speech does not become choppy. Empty text gives no pieces.
 */
export function splitForSpeech(text: string, max = WEB_CHUNK_CHARS): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= max) return [clean];
  // A break only at punctuation followed by a space (or the end): "3.5" and "z.B." stay whole.
  const sentences = clean.match(/.+?(?:[.!?؟…]+(?=\s|$)|$)/g) ?? [clean];
  const pieces: string[] = [];
  for (const sentence of sentences.map((x) => x.trim()).filter(Boolean)) {
    if (sentence.length <= max) {
      pieces.push(sentence);
      continue;
    }
    for (const clause of (sentence.match(/.+?(?:[,،;؛]+(?=\s|$)|$)/g) ?? [sentence]).map((x) => x.trim()).filter(Boolean)) {
      if (clause.length <= max) {
        pieces.push(clause);
        continue;
      }
      let line = '';
      for (const word of clause.split(' ')) {
        if (line && line.length + 1 + word.length > max) {
          pieces.push(line);
          line = word;
        } else line = line ? `${line} ${word}` : word;
      }
      if (line) pieces.push(line);
    }
  }
  const joined: string[] = [];
  for (const piece of pieces) {
    const last = joined[joined.length - 1];
    if (last !== undefined && last.length + 1 + piece.length <= max) joined[joined.length - 1] = `${last} ${piece}`;
    else joined.push(piece);
  }
  return joined;
}

/**
 * How long one piece may take before the engine is considered stuck: generous (4 characters a
 * second at the slow learner rate, plus start-up time), so a slow voice is never cut off.
 */
export const speechDeadlineMs = (text: string): number => 5_000 + text.length * 250;

interface VoiceInfo {
  identifier: string;
  language: string;
  quality?: string;
}

const norm = (tag: string) => tag.toLowerCase().replace('_', '-');

/**
 * Chooses the device voice for the exact course tag (e.g. de-DE before de-AT), preferring enhanced
 * quality. Returns undefined when nothing matches exactly: the engine then uses its own default for
 * the language tag, never a voice of another language.
 */
export function pickVoice(voices: readonly VoiceInfo[], language: LanguageCode): string | undefined {
  const exact = voices.filter((v) => norm(v.language) === norm(SPEECH_LANGUAGE_TAGS[language]));
  const enhanced = exact.find((v) => v.quality === 'Enhanced');
  return (enhanced ?? exact[0])?.identifier;
}

/**
 * The device's own text-to-speech (expo-speech: Android TextToSpeech, iOS AVSpeechSynthesizer).
 * The app sends no request of its own; the system engine reads lesson words, nothing else.
 */
export class DeviceSpeechService implements SpeechService {
  private voices: Promise<string[] | null> | null = null;
  private voiceList: VoiceInfo[] = [];
  private ending: ((reason: SpeechEndReason) => void) | null = null;

  /**
   * `chunked`: read long text piece by piece (the web: Chrome stops a long utterance after about
   * 15 s without an end event). Every piece is also guarded by a deadline on every platform: an
   * engine that never reports the end makes the utterance end as `error` instead of waiting forever.
   */
  constructor(private readonly chunked = Platform.OS === 'web') {
    AppState.addEventListener('change', (state) => {
      // A voice installed in the system settings meanwhile counts once the learner is back.
      if (state === 'active') this.voices = null;
      // Nothing keeps talking once the app is in the background.
      else this.stop();
    });
  }

  supports(language: LanguageCode): Promise<boolean | null> {
    // An empty or failed list means "unknown" (some engines report voices late), never "no",
    // and is not kept: the next question asks the device again.
    const pending = (this.voices ??= Speech.getAvailableVoicesAsync().then(
      (voices) => {
        this.voiceList = voices;
        return voices.length > 0 ? voices.map((v) => v.language) : null;
      },
      () => null,
    ));
    return pending.then((list) => {
      if (!list && this.voices === pending) this.voices = null;
      return list ? list.some((tag) => voiceMatches(tag, language)) : null;
    });
  }

  speak(text: string, language: LanguageCode, callbacks?: SpeakCallbacks): void {
    this.finishCurrent('replaced');
    let ended = false;
    const end = (reason: SpeechEndReason) => {
      if (ended) return;
      ended = true;
      if (this.ending === end) this.ending = null;
      callbacks?.onEnd?.(reason);
    };
    this.ending = end;
    Speech.stop().catch(() => undefined);
    const voice = pickVoice(this.voiceList, language);
    const split = this.chunked ? splitForSpeech(text) : [];
    const pieces = split.length > 0 ? split : [text];
    const play = (index: number) => {
      if (ended) return;
      if (index >= pieces.length) {
        end('done');
        return;
      }
      const piece = pieces[index]!;
      let finished = false;
      const settle = (reason: SpeechEndReason) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (reason === 'done') play(index + 1);
        else end(reason);
      };
      const timer = setTimeout(() => {
        if (finished || ended) return;
        Speech.stop().catch(() => undefined);
        settle('error');
      }, speechDeadlineMs(piece));
      Speech.speak(piece, {
        language: SPEECH_LANGUAGE_TAGS[language],
        ...(voice ? { voice } : {}),
        rate: SPEECH_RATE,
        onDone: () => settle('done'),
        onStopped: () => settle('stopped'),
        onError: () => settle('error'),
      });
      this.cancelTimer = () => {
        finished = true;
        clearTimeout(timer);
      };
    };
    play(0);
  }

  private cancelTimer: (() => void) | null = null;

  stop(): void {
    this.finishCurrent('stopped');
    Speech.stop().catch(() => undefined);
  }

  /** The engine does not always report a replaced utterance as stopped: end it here. */
  private finishCurrent(reason: SpeechEndReason) {
    this.cancelTimer?.();
    this.cancelTimer = null;
    this.ending?.(reason);
  }
}

let service: SpeechService = new DeviceSpeechService();

export function registerSpeechService(next: SpeechService): void {
  service = next;
}

export function getSpeechService(): SpeechService {
  return service;
}
