export type Tool = 'pen' | 'line' | 'rect' | 'ellipse' | 'eraser';
/** What a stroke draws: a free-hand path or a shape from two corner points. */
export type StrokeKind = 'pen' | 'line' | 'rect' | 'ellipse';

export interface Point {
  x: number;
  y: number;
}

export interface Stroke {
  id: string;
  kind: StrokeKind;
  color: string; // #rrggbb
  width: number;
  /** pen: the path; line/rect/ellipse: [start, end]. */
  points: Point[];
}

/** Persisted document (also the shape stored in Supabase `whiteboards.doc`). */
export interface Board {
  v: 1;
  id: string;
  title: string;
  /** Lesson this board belongs to (e.g. "de-a1-3"), or null. */
  lessonId: string | null;
  strokes: Stroke[];
  createdAt: string;
  updatedAt: string;
}

export const LIMITS = {
  strokes: 2000,
  pointsPerStroke: 1500,
  titleLength: 80,
  widthMin: 1,
  widthMax: 40,
  coordinate: 100_000,
  history: 100,
  boardsPerUser: 50,
  /** Upper bound of one serialized board; matches the planned database CHECK. */
  bytes: 512 * 1024,
} as const;

export const INK_COLORS = ['#111111', '#0F766E', '#C62828', '#1D4ED8', '#B7791F'] as const;
export const PEN_WIDTHS = [2, 5, 10] as const;
