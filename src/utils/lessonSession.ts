import type { Exercise } from '@/types';

export interface LessonSession {
  index: number;
  /**
   * The learner's response to the current exercise, or null before answering: the picked option's
   * vocabulary id, the typed text ('write') or the sentence built from the tiles ('order').
   */
  selected: string | null;
  correct: number;
}

export const initialSession: LessonSession = { index: 0, selected: null, correct: 0 };

/** Answering locks the exercise: a second tap on another option is ignored. */
export function answer(session: LessonSession, exercise: Exercise, optionId: string): LessonSession {
  return answerWith(session, optionId, optionId === exercise.answer);
}

/**
 * Records a response whose verdict the caller worked out (a typed word checked with
 * utils/answerCheck, a sentence built from tiles). Locks the exercise like `answer`.
 */
export function answerWith(session: LessonSession, response: string, isCorrect: boolean): LessonSession {
  if (session.selected !== null) return session;
  return { ...session, selected: response, correct: session.correct + (isCorrect ? 1 : 0) };
}

export function next(session: LessonSession): LessonSession {
  return { ...session, index: session.index + 1, selected: null };
}

export function isFinished(session: LessonSession, total: number): boolean {
  return session.index >= total;
}
