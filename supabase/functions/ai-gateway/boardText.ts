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
  /** Generous average advance of a bold Cairo character, in em (Latin ≈ 0.55, Arabic ≈ 0.5). */
  charEm: 0.6,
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

// Arabic harakat and other combining marks take no width of their own.
const MARKS = /[ؐ-ًؚ-ٰٟۖ-ۭ̀-ͯ]/gu;
/** Characters that take up width (code points, combining marks excluded). */
export const visibleLength = (text: string): number => [...text.replace(MARKS, '')].length;

const ORDER: TextSize[] = ['l', 'm', 's'];
const usable = BOARD_TEXT.width - 2 * BOARD_TEXT.margin;
/** How many characters of this size fit on one line of the board. */
export const charsPerLine = (size: TextSize): number => Math.floor(usable / (BOARD_TEXT.charEm * BOARD_TEXT.font[size]));
const widthOf = (text: string, size: TextSize) => visibleLength(text) * BOARD_TEXT.charEm * BOARD_TEXT.font[size];

/** Greedy word wrap; a word longer than a line is cut into pieces. */
function wrap(text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = word;
    while (visibleLength(rest) > max) {
      if (line) {
        lines.push(line);
        line = '';
      }
      const chars = [...rest];
      lines.push(chars.slice(0, max).join(''));
      rest = chars.slice(max).join('');
    }
    const next = line ? `${line} ${rest}` : rest;
    if (visibleLength(next) <= max) line = next;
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
  const fits = ORDER.slice(ORDER.indexOf(size)).find((s) => widthOf(clean, s) <= usable);
  const lines = fits ? [clean] : wrap(clean, charsPerLine('s')).slice(0, maxLines);
  const chosen: TextSize = fits ?? 's';
  const fs = font[chosen];
  const lineHeight = Math.round(fs * lineEm);
  const widest = Math.max(...lines.map((l) => widthOf(l, chosen)));
  // Top of the first line … bottom of the last line's descenders.
  const blockHeight = (lines.length - 1) * lineHeight + fs * (1 + descentEm);
  const left = clamp(x, M, W - M - widest);
  const top = clamp(y, M, H - M - blockHeight);
  return lines.map((line, i) => ({ x: left, y: top + i * lineHeight, text: line, size: chosen }));
}
