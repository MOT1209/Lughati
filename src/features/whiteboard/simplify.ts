import { LIMITS, type Point } from './model';

const round = (n: number) => Math.round(n * 10) / 10;

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
export { distanceToSegment };

/** Ramer–Douglas–Peucker: drops points closer than `epsilon` to the line through their neighbours. */
export function simplify(points: Point[], epsilon = 0.8): Point[] {
  if (points.length < 3) return points.slice();
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let worst = -1;
    let index = -1;
    for (let i = start + 1; i < end; i += 1) {
      const d = distanceToSegment(points[i]!, points[start]!, points[end]!);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (worst > epsilon && index !== -1) {
      keep[index] = true;
      stack.push([start, index], [index, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Simplify, round to 0.1 px and cap the point count: what is stored and synced. */
export function compactPath(points: Point[]): Point[] {
  let result = simplify(points);
  for (let epsilon = 1.6; result.length > LIMITS.pointsPerStroke; epsilon *= 2) result = simplify(result, epsilon);
  return result.map((p) => ({ x: round(p.x), y: round(p.y) }));
}
