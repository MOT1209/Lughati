import type { Point, Stroke } from './model';

/** SVG path data for a free-hand stroke. A single tap becomes a round dot (zero-length segment + round caps). */
export function pathData(points: Point[]): string {
  if (points.length === 0) return '';
  const [first, ...rest] = points;
  const move = `M${first!.x} ${first!.y}`;
  return rest.length === 0 ? `${move}l0 0` : `${move}${rest.map((p) => `L${p.x} ${p.y}`).join('')}`;
}

/** Corner-to-corner box of a rect/ellipse stroke (any drag direction). */
export function boxOf(stroke: Stroke): { x: number; y: number; width: number; height: number } {
  const a = stroke.points[0]!;
  const b = stroke.points[stroke.points.length - 1]!;
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}
