import type { Exercise, Sentence, Vocabulary } from '@/types';

export const OPTIONS_PER_EXERCISE = 4;
/** "Type the word" exercises per lesson (picked deterministically from its words). */
export const WRITE_PER_LESSON = 3;
/** A sentence needs at least this many words to make an "order" exercise. */
export const MIN_ORDER_TOKENS = 3;

/** FNV-1a: a small, stable 32-bit hash of a string, used only to seed `seededRandom`. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: a deterministic generator in [0, 1). Same seed, same sequence, on every device. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One exercise about `word`: distractors are drawn from the whole lesson and the answer's position
 * is picked by a generator seeded with the exercise id, so the set is the same on every run
 * (nothing random to test around) yet neither position nor neighbours give the answer away.
 */
function makeExercise(lessonId: string, words: Vocabulary[], type: Exercise['type'], word: Vocabulary, index: number): Exercise {
  const id = `${lessonId}-${type}-${index + 1}`;
  const random = seededRandom(hash(id));
  const others = shuffled(
    words.filter((other) => other.id !== word.id).map((other) => other.id),
    random,
  );
  const options = others.slice(0, OPTIONS_PER_EXERCISE - 1);
  options.splice(Math.floor(random() * OPTIONS_PER_EXERCISE), 0, word.id);
  return { id, lessonId, type, subjectId: word.id, options, answer: word.id };
}

/** Deterministic shuffle of a copy of `items`, driven by `random`. */
function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * The words of a sentence as tiles, split on spaces. A token that is only punctuation (French
 * "et toi ?") stays with the word before it, so no tile is a lone question mark.
 */
export function sentenceTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const part of text.trim().split(/\s+/)) {
    if (part === '') continue;
    if (/^[\p{P}\p{S}]+$/u.test(part) && tokens.length > 0) tokens[tokens.length - 1] += ` ${part}`;
    else tokens.push(part);
  }
  return tokens;
}

/** Joins tiles back into the sentence they stand for (the inverse of sentenceTokens). */
export function joinTokens(tokens: readonly string[]): string {
  return tokens.join(' ');
}

/**
 * Typing practice is skipped when the language being learned is Arabic: most learners of it have
 * no Arabic keyboard yet, and the tiles of the "order" exercise already practise its script.
 */
const supportsWriting = (words: Vocabulary[]) => words.length > 0 && words[0]!.targetLanguage !== 'ar';

function makeWriteExercises(lessonId: string, words: Vocabulary[]): Exercise[] {
  if (!supportsWriting(words)) return [];
  const random = seededRandom(hash(`${lessonId}-write`));
  const picked = shuffled(words, random).slice(0, WRITE_PER_LESSON);
  // Keep the lesson's own order so the picks read naturally.
  return words
    .filter((word) => picked.includes(word))
    .map((word, index) => ({
      id: `${lessonId}-write-${index + 1}`,
      lessonId,
      type: 'write' as const,
      subjectId: word.id,
      options: [],
      answer: word.id,
    }));
}

function makeOrderExercises(lessonId: string, sentences: Sentence[]): Exercise[] {
  return sentences
    .filter((sentence) => sentence.lessonId === lessonId && sentenceTokens(sentence.text).length >= MIN_ORDER_TOKENS)
    .map((sentence, index) => {
      const id = `${lessonId}-order-${index + 1}`;
      const tokens = sentenceTokens(sentence.text);
      let tiles = shuffled(tokens, seededRandom(hash(id)));
      // Never hand out the answer already in order: rotate by one if the shuffle kept it.
      if (joinTokens(tiles) === joinTokens(tokens)) tiles = [...tiles.slice(1), tiles[0]!];
      return { id, lessonId, type: 'order' as const, subjectId: sentence.id, options: [], answer: sentence.id, tiles };
    });
}

/**
 * Builds a deterministic exercise set from a lesson's vocabulary and sentences, easiest first:
 * every word once as "pick the meaning" and once as "pick the word", then WRITE_PER_LESSON words
 * to type (not for Arabic, see supportsWriting), then each sentence as "put the words in order".
 * Needs at least OPTIONS_PER_EXERCISE words; with fewer it returns no exercises.
 */
export function buildExercises(lessonId: string, words: Vocabulary[], sentences: Sentence[] = []): Exercise[] {
  if (words.length < OPTIONS_PER_EXERCISE) return [];
  return [
    ...words.map((word, index) => makeExercise(lessonId, words, 'multiple-choice', word, index)),
    ...words.map((word, index) => makeExercise(lessonId, words, 'translate', word, index)),
    ...makeWriteExercises(lessonId, words),
    ...makeOrderExercises(lessonId, sentences),
  ];
}

/**
 * Listening practice: every word once as "hear it, pick the written word". Same deterministic
 * options as the quiz (ids `<lesson>-listen-<n>`); empty with fewer than OPTIONS_PER_EXERCISE words.
 */
export function buildListeningExercises(lessonId: string, words: Vocabulary[]): Exercise[] {
  if (words.length < OPTIONS_PER_EXERCISE) return [];
  return words.map((word, index) => makeExercise(lessonId, words, 'listen', word, index));
}

export function scoreRatio(result: { correct: number; total: number }): number {
  return result.total === 0 ? 0 : result.correct / result.total;
}
