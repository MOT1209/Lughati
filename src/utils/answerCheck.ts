import type { LanguageCode } from '@/types';

/**
 * How a typed answer compares with the expected term.
 *  - 'correct': the same once case, punctuation and spacing are ignored.
 *  - 'almost':  counted as right, but the learner should see the exact spelling: only accents or
 *               letters such as ı/i, ß/ss, œ/oe differ, a single typo (two in long answers), or a
 *               leading article/particle is missing ("Apfel" for "der Apfel", "eat" for "to eat").
 *  - 'wrong':   anything else (an empty answer included).
 */
export type AnswerVerdict = 'correct' | 'almost' | 'wrong';

// Arabic short vowels, shadda, sukun, superscript alef and tatweel: not typed by most learners.
const ARABIC_MARKS = /[ً-ْٰـ]/g;
// Apostrophes split words ("l'œil", "geht's"); other punctuation and symbols are dropped.
const APOSTROPHES = /['’`´ʼ]/g;
const PUNCTUATION = /[\p{P}\p{S}]/gu;

/** Leading articles and particles a learner may leave out; only the 'almost' rule uses them. */
const LEADING_WORDS: Partial<Record<LanguageCode, readonly string[]>> = {
  de: ['der', 'die', 'das'],
  en: ['the', 'to', 'a', 'an'],
  es: ['el', 'la', 'los', 'las'],
  fr: ['le', 'la', 'les', 'l', 'à'],
};

/** Case, punctuation and spacing folded away; letters (accents included) kept as typed. */
export function normalizeAnswer(text: string, language: LanguageCode): string {
  let out = text.normalize('NFC');
  out = language === 'tr' ? out.toLocaleLowerCase('tr') : out.toLowerCase();
  if (language === 'ar') {
    out = out.replace(ARABIC_MARKS, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
  }
  return out.replace(APOSTROPHES, ' ').replace(PUNCTUATION, ' ').replace(/\s+/g, ' ').trim();
}

/** A looser form for the 'almost' rules: no accents, no spaces, a few letters folded together. */
function fold(normalized: string): string {
  return normalized
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i')
    .replace(/ß/g, 'ss')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/ /g, '');
}

/** Levenshtein distance, stopping early once it is above `limit`. */
function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      current.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length]!;
}

/** Typos tolerated for an answer of this (folded) length: none for short words. */
function typoAllowance(length: number): number {
  if (length >= 10) return 2;
  if (length >= 5) return 1;
  return 0;
}

/** Variants of the expected answer without a leading article/particle ("der apfel" -> "apfel"). */
function withoutLeadingWord(expected: string, language: LanguageCode): string | null {
  const words = expected.split(' ');
  if (words.length < 2) return null;
  return LEADING_WORDS[language]?.includes(words[0]!) ? words.slice(1).join(' ') : null;
}

export function checkWrittenAnswer(input: string, expected: string, language: LanguageCode): AnswerVerdict {
  const given = normalizeAnswer(input, language);
  const target = normalizeAnswer(expected, language);
  if (given === '' || target === '') return 'wrong';
  if (given === target) return 'correct';

  const givenFolded = fold(given);
  const candidates = [target, withoutLeadingWord(target, language)].filter((c): c is string => c !== null);
  for (const candidate of candidates) {
    const folded = fold(candidate);
    if (givenFolded === folded) return 'almost';
    if (distance(givenFolded, folded, typoAllowance(folded.length)) <= typoAllowance(folded.length)) return 'almost';
  }
  return 'wrong';
}
