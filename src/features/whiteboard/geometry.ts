import { type Point, type Stroke } from './model';
import { distanceToStroke, strokesHitBy, textBox } from './reducer';
import { compactPath } from './simplify';

export { translateStroke } from './reducer';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * How the paper is shown: a world point p appears on screen at p * scale + (x, y).
 * Strokes are always stored in world coordinates, so zooming or a smaller screen never changes them.
 */
export interface View {
  scale: number;
  x: number;
  y: number;
}

export const IDENTITY_VIEW: View = { scale: 1, x: 0, y: 0 };
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 4;

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

export function toWorld(view: View, screen: Point): Point {
  return { x: (screen.x - view.x) / view.scale, y: (screen.y - view.y) / view.scale };
}

/** Area covered by a stroke, including half its line width. */
export function strokeBounds(stroke: Stroke): Box {
  if (stroke.kind === 'text') return textBox(stroke);
  const pts = stroke.kind === 'pen' ? stroke.points : [stroke.points[0]!, stroke.points[stroke.points.length - 1]!];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const half = stroke.width / 2;
  return { x: minX - half, y: minY - half, width: maxX - minX + stroke.width, height: maxY - minY + stroke.width };
}

/** Box around everything on the board, or null for an empty board. */
export function boardBounds(strokes: Stroke[]): Box | null {
  if (strokes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    const b = strokeBounds(s);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** True when the box is fully visible on a screen of `size` with this view. */
export function isVisible(view: View, box: Box, size: { width: number; height: number }): boolean {
  const left = box.x * view.scale + view.x;
  const top = box.y * view.scale + view.y;
  return left >= 0 && top >= 0 && left + box.width * view.scale <= size.width && top + box.height * view.scale <= size.height;
}

/**
 * View that shows the whole box with some padding. Never zooms in past 1:1 (a small drawing stays
 * its real size) and keeps the paper's top-left corner in place when everything already fits.
 */
export function fitView(box: Box | null, size: { width: number; height: number }, padding = 16): View {
  if (!box || size.width <= 0 || size.height <= 0) return IDENTITY_VIEW;
  if (isVisible(IDENTITY_VIEW, box, size)) return IDENTITY_VIEW;
  const scale = clampScale(
    Math.min(1, (size.width - padding * 2) / Math.max(box.width, 1), (size.height - padding * 2) / Math.max(box.height, 1)),
  );
  return {
    scale,
    x: (size.width - box.width * scale) / 2 - box.x * scale,
    y: (size.height - box.height * scale) / 2 - box.y * scale,
  };
}

/** Zoom by `factor` keeping the screen point `focus` still (the pinch centre or the paper centre). */
export function zoomAt(view: View, factor: number, focus: Point): View {
  const scale = clampScale(view.scale * factor);
  const world = toWorld(view, focus);
  return { scale, x: focus.x - world.x * scale, y: focus.y - world.y * scale };
}

/** Pinch: from the view at the start of the gesture, the distance and centre between both fingers. */
export function pinchView(start: View, from: { mid: Point; distance: number }, to: { mid: Point; distance: number }): View {
  const scale = clampScale(start.scale * (to.distance / Math.max(from.distance, 1)));
  const world = toWorld(start, from.mid);
  return { scale, x: to.mid.x - world.x * scale, y: to.mid.y - world.y * scale };
}

/** The top-most stroke under `p` (the last one drawn wins), or null. */
export function topStrokeAt(strokes: Stroke[], p: Point, radius: number): string | null {
  for (let i = strokes.length - 1; i >= 0; i -= 1) {
    const s = strokes[i]!;
    if (distanceToStroke(s, p) <= radius + s.width / 2) return s.id;
  }
  return null;
}

/** Extra points along each segment, so an eraser can cut a long straight piece in its middle. */
function densify(points: Point[], step: number): Point[] {
  const out: Point[] = [points[0]!];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const n = Math.min(64, Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let k = 1; k <= n; k += 1) out.push({ x: a.x + ((b.x - a.x) * k) / (n + 1), y: a.y + ((b.y - a.y) * k) / (n + 1) });
    out.push(b);
  }
  return out;
}

/**
 * Eraser at `p`: a free-hand stroke loses only the part under the eraser (it may split in two);
 * shapes, text and tables are removed whole. Returns the same array when nothing was touched.
 */
export function eraseAt(strokes: Stroke[], p: Point, radius: number, makeId: () => string): Stroke[] {
  const hit = new Set(strokesHitBy(strokes, p, radius));
  if (hit.size === 0) return strokes;
  const out: Stroke[] = [];
  for (const s of strokes) {
    if (!hit.has(s.id)) {
      out.push(s);
      continue;
    }
    if (s.kind !== 'pen' || s.points.length < 2) continue;
    const reach = radius + s.width / 2;
    const runs: Point[][] = [];
    let run: Point[] = [];
    for (const q of densify(s.points, Math.max(1, radius / 2))) {
      if (Math.hypot(q.x - p.x, q.y - p.y) <= reach) {
        if (run.length > 1) runs.push(run);
        run = [];
      } else run.push(q);
    }
    if (run.length > 1) runs.push(run);
    for (const points of runs) out.push({ ...s, id: makeId(), points: compactPath(points) });
  }
  return out;
}

/** Erase along a finger movement from `a` to `b` (fast moves skip far between two events). */
export function eraseAlong(strokes: Stroke[], a: Point, b: Point, radius: number, makeId: () => string): Stroke[] {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, radius)));
  let current = strokes;
  for (let i = 1; i <= steps; i += 1) {
    current = eraseAt(current, { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }, radius, makeId);
  }
  return current;
}
