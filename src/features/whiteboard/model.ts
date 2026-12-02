export type Tool = 'select' | 'pen' | 'line' | 'rect' | 'ellipse' | 'text' | 'table' | 'eraser';
/** What a stroke draws: a free-hand path or a shape from two corner points. */
export type StrokeKind = 'pen' | 'line' | 'rect' | 'ellipse' | 'text' | 'table';

export interface Point {
  x: number;
  y: number;
}

export interface Stroke {
  id: string;
  kind: StrokeKind;
  color: string; // #rrggbb
  width: number;
  /** pen: the path; line/rect/ellipse/table: [start, end]; text: [top-start corner]. */
  points: Point[];
  /** text only: the words written on the board. */
  text?: string;
  /** table only: grid size. */
  rows?: number;
  cols?: number;
}

/** Font size of a text element: grows with the chosen pen width. */
export const textSize = (width: number) => 14 + width * 2;
export const TABLE_SIZES: { rows: number; cols: number }[] = [
  { rows: 2, cols: 2 },
  { rows: 3, cols: 3 },
  { rows: 4, cols: 3 },
];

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
  textLength: 200,
  tableCells: 10,
  boardsPerUser: 50,
  /** Upper bound of one serialized board; matches the planned database CHECK. */
  bytes: 512 * 1024,
} as const;

export const INK_COLORS = ['#111111', '#0F766E', '#C62828', '#1D4ED8', '#B7791F'] as const;
export const PEN_WIDTHS = [2, 5, 10] as const;
