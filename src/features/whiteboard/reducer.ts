import { LIMITS, textSize, type Point, type Stroke } from './model';
import { distanceToSegment } from './simplify';

export interface BoardState {
  strokes: Stroke[];
  past: Stroke[][];
  future: Stroke[][];
}

export type BoardAction =
  | { type: 'add'; stroke: Stroke }
  | { type: 'addMany'; strokes: Stroke[] }
  | { type: 'move'; id: string; dx: number; dy: number }
  /** The eraser's result: the board as it is after one erasing gesture. */
  | { type: 'replace'; strokes: Stroke[] }
  | { type: 'erase'; ids: string[] }
  | { type: 'clear' }
  | { type: 'undo' }
  | { type: 'redo' };

export const initialBoardState = (strokes: Stroke[] = []): BoardState => ({ strokes, past: [], future: [] });

const commit = (state: BoardState, strokes: Stroke[]): BoardState => ({
  strokes,
  past: [...state.past, state.strokes].slice(-LIMITS.history),
  future: [],
});

/** Pure board logic: every edit is undoable; any new edit drops the redo branch. */
export function boardReducer(state: BoardState, action: BoardAction): BoardState {
  switch (action.type) {
    case 'add':
      return state.strokes.length >= LIMITS.strokes ? state : commit(state, [...state.strokes, action.stroke]);
    case 'addMany': {
      const room = LIMITS.strokes - state.strokes.length;
      if (room <= 0 || action.strokes.length === 0) return state;
      return commit(state, [...state.strokes, ...action.strokes.slice(0, room)]);
    }
    case 'move': {
      if (action.dx === 0 && action.dy === 0) return state;
      let found = false;
      const next = state.strokes.map((s) => {
        if (s.id !== action.id) return s;
        found = true;
        return translateStroke(s, action.dx, action.dy);
      });
      return found ? commit(state, next) : state;
    }
    case 'replace':
      return action.strokes === state.strokes ? state : commit(state, action.strokes.slice(0, LIMITS.strokes));
    case 'erase': {
      const ids = new Set(action.ids);
      const next = state.strokes.filter((s) => !ids.has(s.id));
      return next.length === state.strokes.length ? state : commit(state, next);
    }
    case 'clear':
      return state.strokes.length === 0 ? state : commit(state, []);
    case 'undo': {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return { strokes: previous, past: state.past.slice(0, -1), future: [state.strokes, ...state.future] };
    }
    case 'redo': {
      const next = state.future[0];
      if (!next) return state;
      return { strokes: next, past: [...state.past, state.strokes], future: state.future.slice(1) };
    }
  }
}

/** The same stroke shifted by (dx, dy), kept inside the allowed coordinate range. */
export function translateStroke(stroke: Stroke, dx: number, dy: number): Stroke {
  const limit = (n: number) => Math.max(-LIMITS.coordinate, Math.min(LIMITS.coordinate, n));
  return { ...stroke, points: stroke.points.map((p) => ({ x: limit(p.x + dx), y: limit(p.y + dy) })) };
}

function rectEdges(a: Point, b: Point): [Point, Point][] {
  const tr = { x: b.x, y: a.y };
  const bl = { x: a.x, y: b.y };
  return [[a, tr], [tr, b], [b, bl], [bl, a]];
}

/** Approximate box of a text element (no font metrics available in a pure module). */
export function textBox(stroke: Stroke): { x: number; y: number; width: number; height: number } {
  const size = textSize(stroke.width);
  const p = stroke.points[0]!;
  return { x: p.x, y: p.y, width: Math.max(size, (stroke.text ?? '').length * size * 0.6), height: size * 1.3 };
}

/** Distance from `p` to the drawn outline of `stroke` (shapes are hit on their outline, not their fill). */
export function distanceToStroke(stroke: Stroke, p: Point): number {
  const pts = stroke.points;
  if (pts.length === 0) return Infinity;
  if (stroke.kind === 'text') {
    const b = textBox(stroke);
    const dx = Math.max(b.x - p.x, 0, p.x - (b.x + b.width));
    const dy = Math.max(b.y - p.y, 0, p.y - (b.y + b.height));
    return Math.hypot(dx, dy); // anywhere on the words counts as a hit
  }
  if (pts.length === 1) return Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y);
  if (stroke.kind === 'table') {
    const a = pts[0]!;
    const b = pts[pts.length - 1]!;
    const lines = rectEdges(a, b);
    const rows = stroke.rows ?? 3;
    const cols = stroke.cols ?? 3;
    for (let i = 1; i < rows; i += 1) {
      const y = a.y + ((b.y - a.y) * i) / rows;
      lines.push([{ x: a.x, y }, { x: b.x, y }]);
    }
    for (let i = 1; i < cols; i += 1) {
      const x = a.x + ((b.x - a.x) * i) / cols;
      lines.push([{ x, y: a.y }, { x, y: b.y }]);
    }
    return Math.min(...lines.map(([s, e]) => distanceToSegment(p, s, e)));
  }
  if (stroke.kind === 'rect') return Math.min(...rectEdges(pts[0]!, pts[pts.length - 1]!).map(([a, b]) => distanceToSegment(p, a, b)));
  if (stroke.kind === 'ellipse') {
    const a = pts[0]!;
    const b = pts[pts.length - 1]!;
    const rx = Math.abs(b.x - a.x) / 2 || 0.5;
    const ry = Math.abs(b.y - a.y) / 2 || 0.5;
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const k = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry); // 1 = on the outline
    return Math.abs(k - 1) * Math.min(rx, ry);
  }
  let best = Infinity;
  for (let i = 1; i < pts.length; i += 1) best = Math.min(best, distanceToSegment(p, pts[i - 1]!, pts[i]!));
  return best;
}

/** Ids of the strokes under the eraser at `p` (stroke half-width counts toward the hit). */
export function strokesHitBy(strokes: Stroke[], p: Point, radius: number): string[] {
  return strokes.filter((s) => distanceToStroke(s, p) <= radius + s.width / 2).map((s) => s.id);
}
