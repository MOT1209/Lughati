import { INK_COLORS, LIMITS, type Board, type Point, type Stroke, type StrokeKind } from './model';

const KINDS: StrokeKind[] = ['pen', 'line', 'rect', 'ellipse', 'text', 'table'];
const COLOR = /^#[0-9a-fA-F]{6}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= LIMITS.coordinate;

function parsePoints(raw: unknown): Point[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > LIMITS.pointsPerStroke) return null;
  const out: Point[] = [];
  for (const p of raw) {
    if (!isObject(p) || !finite(p.x) || !finite(p.y)) return null;
    out.push({ x: p.x, y: p.y });
  }
  return out;
}

function parseStroke(raw: unknown): Stroke | null {
  if (!isObject(raw)) return null;
  const { id, kind, color, width } = raw;
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) return null;
  if (typeof kind !== 'string' || !KINDS.includes(kind as StrokeKind)) return null;
  const points = parsePoints(raw.points);
  if (!points) return null;
  const stroke: Stroke = {
    id,
    kind: kind as StrokeKind,
    color: typeof color === 'string' && COLOR.test(color) ? color : INK_COLORS[0],
    width: finite(width) ? Math.min(LIMITS.widthMax, Math.max(LIMITS.widthMin, width)) : 3,
    points,
  };
  if (kind === 'text') {
    const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, LIMITS.textLength) : '';
    if (!text) return null;
    stroke.text = text;
  }
  if (kind === 'table') {
    const size = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= LIMITS.tableCells ? v : 3);
    stroke.rows = size(raw.rows);
    stroke.cols = size(raw.cols);
  }
  return stroke;
}

export function serializeBoard(board: Board): string {
  return JSON.stringify(board);
}

/** Defensive: anything malformed is dropped (a bad stroke) or rejected (a bad document), never thrown. */
export function parseBoard(input: unknown): Board | null {
  let raw = input;
  if (typeof input === 'string') {
    if (input.length > LIMITS.bytes) return null;
    try {
      raw = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!isObject(raw) || raw.v !== 1 || typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > 64) return null;
  if (!Array.isArray(raw.strokes)) return null;
  const strokes: Stroke[] = [];
  const seen = new Set<string>();
  for (const s of raw.strokes.slice(0, LIMITS.strokes)) {
    const stroke = parseStroke(s);
    if (stroke && !seen.has(stroke.id)) {
      seen.add(stroke.id);
      strokes.push(stroke);
    }
  }
  const now = new Date().toISOString();
  return {
    v: 1,
    id: raw.id,
    title: typeof raw.title === 'string' ? raw.title.slice(0, LIMITS.titleLength) : '',
    lessonId: typeof raw.lessonId === 'string' && raw.lessonId.length <= 64 ? raw.lessonId : null,
    strokes,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
  };
}
