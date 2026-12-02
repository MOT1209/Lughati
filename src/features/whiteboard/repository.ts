import { STORAGE_KEYS } from '@/constants/app';
import type { KeyValueStorage } from '@/services/storage';

import { LIMITS, type Board } from './model';
import { parseBoard, serializeBoard } from './serialize';

export interface BoardSummary {
  id: string;
  title: string;
  lessonId: string | null;
  strokeCount: number;
  updatedAt: string;
}

export interface BoardRepository {
  list(): Promise<BoardSummary[]>;
  get(id: string): Promise<Board | null>;
  /** Saves with a fresh updatedAt and returns the stored board. */
  save(board: Board): Promise<Board>;
  /** Stores a board exactly as given (keeps its updatedAt): used when a newer copy arrives from the cloud. */
  put(board: Board): Promise<void>;
  remove(id: string): Promise<void>;
}

export const newBoardId = () => `wb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function createBoard(lessonId: string | null = null, title = ''): Board {
  const now = new Date().toISOString();
  return { v: 1, id: newBoardId(), title, lessonId, strokes: [], createdAt: now, updatedAt: now };
}

/** The board linked to a lesson: the existing one (most recently edited) or a new one titled after it. */
export async function openLessonBoard(repo: BoardRepository, lessonId: string, title: string): Promise<string> {
  const existing = (await repo.list()).find((b) => b.lessonId === lessonId);
  if (existing) return existing.id;
  const created = await repo.save(createBoard(lessonId, title.slice(0, LIMITS.titleLength)));
  return created.id;
}

/**
 * Local-first board store, one blob per user (reads are defensive: corrupt data means "nothing
 * saved"). Saves are serialized so two quick edits cannot overwrite each other.
 */
export function createBoardRepository(storage: KeyValueStorage, userId: string): BoardRepository {
  const key = `${STORAGE_KEYS.whiteboards}:${userId}`;
  let queue: Promise<unknown> = Promise.resolve();

  async function readAll(): Promise<Board[]> {
    try {
      const raw = await storage.getItem(key);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      const list = typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { boards?: unknown }).boards) ? (parsed as { boards: unknown[] }).boards : [];
      return list.map((b) => parseBoard(b)).filter((b): b is Board => b !== null);
    } catch {
      return [];
    }
  }
  const writeAll = (boards: Board[]) => storage.setItem(key, JSON.stringify({ v: 1, boards }));
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  return {
    async list() {
      const boards = await readAll();
      return boards
        .map((b) => ({ id: b.id, title: b.title, lessonId: b.lessonId, strokeCount: b.strokes.length, updatedAt: b.updatedAt }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async get(id) {
      return (await readAll()).find((b) => b.id === id) ?? null;
    },
    save(board) {
      return serial(async () => {
        if (serializeBoard(board).length > LIMITS.bytes) throw new Error('board_too_large');
        const stored = { ...board, updatedAt: new Date().toISOString() };
        const others = (await readAll()).filter((b) => b.id !== board.id);
        await writeAll([stored, ...others].slice(0, LIMITS.boardsPerUser));
        return stored;
      });
    },
    put(board) {
      return serial(async () => {
        const others = (await readAll()).filter((b) => b.id !== board.id);
        await writeAll([board, ...others].slice(0, LIMITS.boardsPerUser));
      });
    },
    remove(id) {
      return serial(async () => {
        await writeAll((await readAll()).filter((b) => b.id !== id));
      });
    },
  };
}
