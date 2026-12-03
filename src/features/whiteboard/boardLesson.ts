import { placeText } from './boardText';
import { INK_COLORS, LIMITS, PEN_WIDTHS, type Stroke } from './model';

/**
 * A tutor's whiteboard explanation (from the AI gateway, tutor `format: 'board'`): steps that are
 * spoken aloud while their drawing appears. Coordinates are on a fixed 600×800 (portrait) board, which is
 * also used as world coordinates when the lesson is saved as an ordinary board.
 */
export const BOARD_SIZE = { width: 600, height: 800 } as const;
const MAX_STEPS = 6;
const MAX_ITEMS = 10;

export type BoardColor = 'ink' | 'teal' | 'red' | 'blue' | 'gold';
export type BoardItem =
  | { t: 'text'; x: number; y: number; text: string; color: BoardColor; size: 's' | 'm' | 'l' }
  | { t: 'line' | 'arrow'; x1: number; y1: number; x2: number; y2: number; color: BoardColor }
  | { t: 'rect' | 'ellipse'; x: number; y: number; w: number; h: number; color: BoardColor };
export interface BoardStep {
  say: string;
  items: BoardItem[];
}
export interface BoardLesson {
  title: string;
  steps: BoardStep[];
}

const INK: Record<BoardColor, string> = { ink: INK_COLORS[0], teal: INK_COLORS[1], red: INK_COLORS[2], blue: INK_COLORS[3], gold: INK_COLORS[4] };
// Text sizes fit a phone: the 600-wide board is shown about 350 points wide (textSize(10) = 34 → ~20 pt).
const TEXT_WIDTH = { s: 5, m: 10, l: 16 } as const;
const LINE_WIDTH = PEN_WIDTHS[1];
const ARROW_HEAD = 18;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : null);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim().length > 0 ? v.trim().slice(0, max) : null);
const colorOf = (v: unknown): BoardColor => (typeof v === 'string' && v in INK ? (v as BoardColor) : 'ink');

/** One item as sent, or several when a long text is split into lines; [] when unusable. */
function asItems(v: unknown): BoardItem[] {
  if (!isObj(v)) return [];
  if (v.t === 'text') {
    const color = colorOf(v.color);
    const { width: W, height: H } = BOARD_SIZE;
    const [x, y, s] = [num(v.x, W), num(v.y, H), text(v.text, LIMITS.textLength)];
    if (x === null || y === null || !s) return [];
    // Kept fully on the board (also for an answer from a gateway that did not place it yet).
    return placeText(x, y, s, v.size === 's' || v.size === 'l' ? v.size : 'm').map((p) => ({ t: 'text', ...p, color }));
  }
  const item = asItem(v);
  return item ? [item] : [];
}

function asItem(v: Record<string, unknown>): BoardItem | null {
  const color = colorOf(v.color);
  const { width: W, height: H } = BOARD_SIZE;
  if (v.t === 'line' || v.t === 'arrow') {
    const [x1, y1, x2, y2] = [num(v.x1, W), num(v.y1, H), num(v.x2, W), num(v.y2, H)];
    return x1 === null || y1 === null || x2 === null || y2 === null ? null : { t: v.t, x1, y1, x2, y2, color };
  }
  if (v.t === 'rect' || v.t === 'ellipse') {
    const [x, y, w, h] = [num(v.x, W), num(v.y, H), num(v.w, W), num(v.h, H)];
    return x === null || y === null || w === null || h === null ? null : { t: v.t, x, y, w, h, color };
  }
  return null;
}

/** Reads a lesson defensively (the gateway validated it already); null when nothing usable is left. */
export function asBoardLesson(v: unknown): BoardLesson | null {
  if (!isObj(v) || !Array.isArray(v.steps)) return null;
  const steps: BoardStep[] = [];
  for (const raw of v.steps.slice(0, MAX_STEPS)) {
    if (!isObj(raw)) continue;
    const say = text(raw.say, 300);
    if (!say) continue;
    const items = Array.isArray(raw.items) ? raw.items.slice(0, MAX_ITEMS).flatMap(asItems) : [];
    steps.push({ say, items });
  }
  if (!steps.some((s) => s.items.length > 0)) return null;
  return { title: text(v.title, LIMITS.titleLength) ?? '', steps };
}

/** The strokes one item draws; `id` makes each stroke's id (ids must be unique on a board). */
export function itemStrokes(item: BoardItem, id: () => string): Stroke[] {
  const color = INK[item.color];
  if (item.t === 'text') return [{ id: id(), kind: 'text', color, width: TEXT_WIDTH[item.size], points: [{ x: item.x, y: item.y }], text: item.text }];
  if (item.t === 'rect' || item.t === 'ellipse') {
    return [{ id: id(), kind: item.t, color, width: LINE_WIDTH, points: [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }] }];
  }
  // Only line and arrow are left here (TS cannot narrow a union-typed discriminant on its own).
  const { x1, y1, x2, y2 } = item as Extract<BoardItem, { x1: number }>;
  const a = { x: x1, y: y1 };
  const b = { x: x2, y: y2 };
  const line: Stroke = { id: id(), kind: 'line', color, width: LINE_WIDTH, points: [a, b] };
  if (item.t === 'line') return [line];
  // Arrow head: two short strokes back from the tip, 30° either side of the line.
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const wing = (turn: number): Stroke => ({
    id: id(),
    kind: 'line',
    color,
    width: LINE_WIDTH,
    points: [b, { x: b.x - ARROW_HEAD * Math.cos(angle + turn), y: b.y - ARROW_HEAD * Math.sin(angle + turn) }],
  });
  return [line, wing(Math.PI / 6), wing(-Math.PI / 6)];
}

/** Strokes per step, in order: step i shows the strokes of steps 0..i. */
export function lessonStrokes(lesson: BoardLesson, id: () => string): Stroke[][] {
  return lesson.steps.map((step) => step.items.flatMap((item) => itemStrokes(item, id)));
}
