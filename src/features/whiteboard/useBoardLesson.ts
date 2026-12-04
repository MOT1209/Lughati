import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useAiAction } from '@/hooks/useAiAction';
import { useSpeechSupport } from '@/hooks/useSpeechSupport';
import { explainOnBoard, type AIContext } from '@/services/ai';
import { getSpeechService, type SpeechEndReason } from '@/services/speech';
import type { LanguageCode } from '@/types';

import { lessonStrokes, type BoardLesson } from './boardLesson';
import { LIMITS, type Stroke } from './model';
import { nextStrokeId } from './WhiteboardCanvas';

/**
 * - `paused`: stopped by the learner, by an interruption (background, leaving the screen, another
 *   voice) or by a speech failure; it resumes only when the learner presses Play.
 * - `finished`: the last step was read to its end; Play starts again from the first step.
 */
export type PlaybackMode = 'paused' | 'playing' | 'finished';

export interface LoadedLesson {
  data: BoardLesson;
  strokes: Stroke[][];
  /** The question this lesson answers (the input field may hold a newer one). */
  question: string;
}

/**
 * The life cycle of a tutor's board lesson, kept out of the screen:
 * - a request applies only while it is the latest one; saving or a newer request makes it stale,
 *   and an answer that arrives while the screen is not focused is shown paused, never played;
 * - only a sentence read to its end ('done') moves to the next step; any interruption pauses;
 * - leaving the screen or the app pauses and stops the voice; nothing resumes on its own;
 * - one save at a time, and never while a request is running;
 * - when the device reports no voice for the language, nothing is read aloud (another language's
 *   voice would read it wrongly or the engine would stay silent while the steps move on): the
 *   lesson stays paused and the learner moves with Previous/Next (`noVoice`).
 */
export function useBoardLesson(context: AIContext | null, language: LanguageCode) {
  const [lesson, setLesson] = useState<LoadedLesson | null>(null);
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<PlaybackMode>('paused');
  const [speechFailed, setSpeechFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const noVoice = !useSpeechSupport(language);
  const savingRef = useRef(false);
  const request = useRef(0);
  const utterance = useRef(0);
  const focusedRef = useRef(false);
  /** The utterance the lesson started and that has not ended yet; only then may it stop the shared voice. */
  const speaking = useRef<number | null>(null);
  /** Stops the lesson's own sentence; another screen's voice that replaced it keeps talking. */
  const release = useCallback(() => {
    if (speaking.current === null) return;
    speaking.current = null;
    getSpeechService().stop();
  }, []);
  /** An interruption from outside (screen or app left): pause at once, before any later 'done' can move on. */
  const interrupt = useCallback(() => {
    utterance.current += 1;
    release();
    setMode((m) => (m === 'playing' ? 'paused' : m));
  }, [release]);

  const action = useAiAction(async (q: string) => {
    if (!context) throw new Error('no profile');
    return explainOnBoard(context, q);
  });

  const last = lesson ? lesson.data.steps.length - 1 : 0;

  const explain = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || action.loading || savingRef.current) return;
      const mine = ++request.current;
      const data = await action.run(q);
      // Stale (saved meanwhile, or a newer request) or failed: the lesson on screen stays as it is.
      if (!data || request.current !== mine) return;
      setLesson({ data, strokes: lessonStrokes(data, nextStrokeId), question: q });
      setStep(0);
      setSpeechFailed(false);
      // Plays only in the foreground; an unknown state (null at startup on some platforms) counts as foreground.
      const app = AppState.currentState as string | null;
      setMode(focusedRef.current && app !== 'background' && app !== 'inactive' ? 'playing' : 'paused');
    },
    [action],
  );

  // While playing: read the current step; only its natural end moves on.
  useEffect(() => {
    if (!lesson || mode !== 'playing' || noVoice) return;
    const mine = ++utterance.current;
    speaking.current = mine;
    getSpeechService().speak(lesson.data.steps[step]!.say, language, {
      onEnd: (reason: SpeechEndReason) => {
        if (speaking.current === mine) speaking.current = null;
        if (utterance.current !== mine) return;
        if (reason === 'done') {
          if (step < last) setStep(step + 1);
          else setMode('finished');
          return;
        }
        if (reason === 'error') setSpeechFailed(true);
        setMode('paused');
      },
    });
    return () => {
      // Invalidate first: the stop below ends this utterance, and that end must be ignored.
      utterance.current += 1;
      release();
    };
  }, [lesson, step, mode, last, language, release, noVoice]);

  // Leaving the screen (another screen on top, back) or the app pauses; nothing resumes by itself.
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      return () => {
        focusedRef.current = false;
        interrupt();
      };
    }, [interrupt]),
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') interrupt();
    });
    return () => sub.remove();
  }, [interrupt]);
  useEffect(
    () => () => {
      request.current += 1;
      utterance.current += 1;
      release();
    },
    [release],
  );

  const goTo = useCallback(
    (next: number) => {
      setMode('paused');
      setStep(Math.max(0, Math.min(last, next)));
    },
    [last],
  );
  const pause = useCallback(() => setMode((m) => (m === 'playing' ? 'paused' : m)), []);
  /** Play from the current step; after the lesson was read to its end, from the first step. */
  const play = useCallback(() => {
    if (!lesson || noVoice) return;
    if (mode === 'finished') setStep(0);
    setSpeechFailed(false);
    setMode('playing');
  }, [lesson, mode, noVoice]);

  /** Saves every stroke of the lesson as an ordinary board; null when nothing was saved. */
  const save = useCallback(
    async (store: (title: string, strokes: Stroke[]) => Promise<string>): Promise<string | null> => {
      if (!lesson || savingRef.current || action.loading) return null;
      savingRef.current = true;
      setSaving(true);
      setMode((m) => (m === 'playing' ? 'paused' : m));
      // A request still on its way must not replace or replay anything after the save.
      request.current += 1;
      try {
        const title = (lesson.data.title || lesson.question).slice(0, LIMITS.titleLength);
        return await store(title, lesson.strokes.flat());
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [lesson, action.loading],
  );

  const visible = useMemo(() => (lesson ? lesson.strokes.slice(0, step + 1).flat() : []), [lesson, step]);

  // Without a voice nothing plays, also when the answer about the voices arrives after Play.
  const shown: PlaybackMode = noVoice && mode === 'playing' ? 'paused' : mode;
  return { lesson, step, last, mode: shown, playing: shown === 'playing', noVoice, speechFailed, saving, visible, action, explain, goTo, pause, play, save };
}
