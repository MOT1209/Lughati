/**
 * Where tutor board text may go so that it stays fully visible on the 600×800 board.
 *
 * KEEP IN STEP with src/features/whiteboard/boardText.ts (the app applies the same rule to what it
 * receives; src/features/whiteboard/boardText.parity.test.ts runs both on the same cases). No
 * imports: both sides copy this file.
 *
 * The renderer (WhiteboardCanvas StrokeShape) is not changed: a text item's point is its top-start
 * corner, the baseline is drawn at y + fontSize, the text is anchored at x and runs to the right
 * (also Arabic: the shaping engine orders the glyphs inside that box) and is never wrapped. So the
 * rule moves and splits text at validation time, which also leaves every saved board as it was.
 */
export const BOARD_TEXT = {
  width: 600,
  height: 800,
  /** Font size per item size: textSize(width) = 14 + 2 × width for the widths 5 / 10 / 16. */
  font: { s: 24, m: 34, l: 46 },
  margin: 12,
  /**
   * Upper bounds of a bold Cairo glyph's advance, in em, per kind of character (an average would let
   * wide text such as "WWW" run past the edge): wide Latin letters (W ≈ 0.90 em), other capitals,
   * Arabic letters, everything else.
   */
  charEm: { wide: 0.95, upper: 0.75, arabic: 0.65, other: 0.6 },
  /** Below the baseline: Arabic descenders in Cairo reach about 0.45 em. */
  descentEm: 0.45,
  /** Distance between two lines of a split text. */
  lineEm: 1.45,
  /** A text never becomes more lines than this; the rest is cut. */
  maxLines: 4,
} as const;

export type TextSize = keyof typeof BOARD_TEXT.font;
export interface PlacedText {
  x: number;
  y: number;
  text: string;
  size: TextSize;
}

// Arabic harakat and other combining marks take no width of their own and stay with their letter.
const MARK = /[ؐ-ًؚ-ٰٟۖ-ۭ̀-ͯ]/u;
const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/u;

/** A base character with the marks that follow it (never split apart). */
export function clusters(text: string): string[] {
  const out: string[] = [];
  for (const ch of text) {
    if (MARK.test(ch) && out.length > 0) out[out.length - 1] += ch;
    else out.push(ch);
  }
  return out;
}
/** Characters that take up width (combining marks excluded). */
export const visibleLength = (text: string): number => clusters(text).filter((c) => !MARK.test(c[0]!)).length;

const emOf = (cluster: string): number => {
  const ch = cluster[0]!;
  const { charEm } = BOARD_TEXT;
  if (MARK.test(ch)) return 0;
  if (/[MWmw@%]/.test(ch)) return charEm.wide;
  if (/[A-ZÀ-ÞĀ-ž]/.test(ch) && ch === ch.toUpperCase() && ch !== ch.toLowerCase()) return charEm.upper;
  if (ARABIC.test(ch)) return charEm.arabic;
  return charEm.other;
};
/** Estimated width of a text at a size: an upper bound per character, never an average. */
export const estimateWidth = (text: string, size: TextSize): number => clusters(text).reduce((w, c) => w + emOf(c), 0) * BOARD_TEXT.font[size];

const ORDER: TextSize[] = ['l', 'm', 's'];
const usable = BOARD_TEXT.width - 2 * BOARD_TEXT.margin;
/** Floating-point slack: 40 × 0.6 × 24 is a hair above 576. */
const EPSILON = 1e-6;
/** About how many ordinary characters of this size fit on one line (guidance for the prompt). */
export const charsPerLine = (size: TextSize): number => Math.floor(usable / (BOARD_TEXT.charEm.other * BOARD_TEXT.font[size]));

/** Greedy word wrap by width; a word wider than a line is cut between clusters (marks stay with their letter). */
function wrap(text: string, size: TextSize): string[] {
  const fits = (t: string) => estimateWidth(t, size) <= usable + EPSILON;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = word;
    while (!fits(rest)) {
      if (line) {
        lines.push(line);
        line = '';
      }
      const parts = clusters(rest);
      let n = 1;
      while (n < parts.length && fits(parts.slice(0, n + 1).join(''))) n += 1;
      lines.push(parts.slice(0, n).join(''));
      rest = parts.slice(n).join('');
    }
    const next = line ? `${line} ${rest}` : rest;
    if (fits(next)) line = next;
    else {
      lines.push(line);
      line = rest;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const clamp = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v)));

/**
 * Places one text item so that every glyph is inside the board: the size is reduced (l → m → s)
 * until the text fits on one line, otherwise it is wrapped at the small size into up to
 * `maxLines` lines; then x and y are moved inside the margins (nothing is ever dropped for being
 * near an edge). Empty text gives no lines.
 */
export function placeText(x: number, y: number, text: string, size: TextSize): PlacedText[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const { width: W, height: H, margin: M, font, descentEm, lineEm, maxLines } = BOARD_TEXT;
  const fits = ORDER.slice(ORDER.indexOf(size)).find((s) => estimateWidth(clean, s) <= usable + EPSILON);
  const lines = fits ? [clean] : wrap(clean, 's').slice(0, maxLines);
  const chosen: TextSize = fits ?? 's';
  const fs = font[chosen];
  const lineHeight = Math.round(fs * lineEm);
  const widest = Math.max(...lines.map((l) => estimateWidth(l, chosen)));
  // Top of the first line … bottom of the last line's descenders.
  const blockHeight = (lines.length - 1) * lineHeight + fs * (1 + descentEm);
  const left = clamp(x, M, W - M - widest);
  const top = clamp(y, M, H - M - blockHeight);
  return lines.map((line, i) => ({ x: left, y: top + i * lineHeight, text: line, size: chosen }));
}
