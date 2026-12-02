import { createMemoryStorage } from '@/services/storage';

import type { Stroke } from './model';
import { LIMITS } from './model';
import { boardReducer, initialBoardState, strokesHitBy } from './reducer';
import { createBoard, createBoardRepository, openLessonBoard } from './repository';
import { parseBoard, serializeBoard } from './serialize';
import { compactPath, simplify } from './simplify';

const pen = (id: string, pts: [number, number][] = [[0, 0], [10, 10]]): Stroke => ({ id, kind: 'pen', color: '#111111', width: 4, points: pts.map(([x, y]) => ({ x, y })) });

describe('boardReducer', () => {
  it('adds, undoes and redoes; a new edit drops the redo branch', () => {
    let s = boardReducer(initialBoardState(), { type: 'add', stroke: pen('a') });
    s = boardReducer(s, { type: 'add', stroke: pen('b') });
    s = boardReducer(s, { type: 'undo' });
    expect(s.strokes.map((x) => x.id)).toEqual(['a']);
    s = boardReducer(s, { type: 'redo' });
    expect(s.strokes.map((x) => x.id)).toEqual(['a', 'b']);
    s = boardReducer(s, { type: 'undo' });
    s = boardReducer(s, { type: 'add', stroke: pen('c') });
    expect(s.future).toEqual([]);
    expect(boardReducer(s, { type: 'redo' })).toBe(s);
  });

  it('erase and clear are undoable; no-ops return the same state', () => {
    const base = boardReducer(boardReducer(initialBoardState(), { type: 'add', stroke: pen('a') }), { type: 'add', stroke: pen('b') });
    expect(boardReducer(base, { type: 'erase', ids: ['zzz'] })).toBe(base);
    const erased = boardReducer(base, { type: 'erase', ids: ['a'] });
    expect(erased.strokes.map((x) => x.id)).toEqual(['b']);
    expect(boardReducer(boardReducer(erased, { type: 'clear' }), { type: 'undo' }).strokes).toHaveLength(1);
    expect(boardReducer(initialBoardState(), { type: 'clear' }).past).toEqual([]);
  });

  it('caps history and strokes', () => {
    let s = initialBoardState();
    for (let i = 0; i < LIMITS.history + 20; i += 1) s = boardReducer(s, { type: 'add', stroke: pen(`s${i}`) });
    expect(s.past).toHaveLength(LIMITS.history);
    const full = initialBoardState(Array.from({ length: LIMITS.strokes }, (_, i) => pen(`f${i}`)));
    expect(boardReducer(full, { type: 'add', stroke: pen('extra') })).toBe(full);
  });
});

describe('eraser hit-testing', () => {
  it('hits a pen line near the point, shape outlines, but not shape interiors', () => {
    const line = pen('line', [[0, 0], [100, 0]]);
    const rect: Stroke = { id: 'rect', kind: 'rect', color: '#111111', width: 2, points: [{ x: 200, y: 200 }, { x: 300, y: 300 }] };
    const ellipse: Stroke = { id: 'ell', kind: 'ellipse', color: '#111111', width: 2, points: [{ x: 400, y: 400 }, { x: 500, y: 500 }] };
    const all = [line, rect, ellipse];
    expect(strokesHitBy(all, { x: 50, y: 6 }, 8)).toEqual(['line']);
    expect(strokesHitBy(all, { x: 250, y: 201 }, 4)).toEqual(['rect']);
    expect(strokesHitBy(all, { x: 250, y: 250 }, 4)).toEqual([]);
    expect(strokesHitBy(all, { x: 450, y: 401 }, 4)).toEqual(['ell']);
    expect(strokesHitBy(all, { x: 450, y: 450 }, 4)).toEqual([]);
  });
});

describe('simplify', () => {
  it('drops collinear points but keeps the corners', () => {
    const pts = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
    expect(simplify(pts)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
  });
  it('rounds and caps the point count', () => {
    const wiggle = Array.from({ length: 5000 }, (_, i) => ({ x: i * 1.234567, y: (i % 2) * 3.3333 }));
    const out = compactPath(wiggle);
    expect(out.length).toBeLessThanOrEqual(LIMITS.pointsPerStroke);
    expect(Number.isInteger(out[1]!.x * 10)).toBe(true);
  });
});

describe('serialize / parse', () => {
  it('round-trips a board', () => {
    const board = { ...createBoard('de-a1-1', 'Notes'), strokes: [pen('a')] };
    expect(parseBoard(serializeBoard(board))).toEqual(board);
  });
  it('rejects bad documents and drops bad strokes without throwing', () => {
    expect(parseBoard('not json')).toBeNull();
    expect(parseBoard({ v: 2, id: 'x', strokes: [] })).toBeNull();
    expect(parseBoard({ v: 1, id: 'x', strokes: 'nope' })).toBeNull();
    const parsed = parseBoard({
      v: 1,
      id: 'x',
      strokes: [
        pen('ok'),
        pen('ok'), // duplicate id
        { id: 'bad-kind', kind: 'laser', color: '#111111', width: 2, points: [{ x: 1, y: 1 }] },
        { id: 'nan', kind: 'pen', color: '#111111', width: 2, points: [{ x: NaN, y: 1 }] },
        { id: 'far', kind: 'pen', color: '#111111', width: 2, points: [{ x: 1e9, y: 1 }] },
        { id: 'style', kind: 'pen', color: 'red; x', width: 9999, points: [{ x: 1, y: 1 }] },
      ],
    });
    expect(parsed!.strokes.map((s) => s.id)).toEqual(['ok', 'style']);
    expect(parsed!.strokes[1]).toMatchObject({ color: '#111111', width: LIMITS.widthMax });
  });
});

describe('board repository', () => {
  it('saves, lists newest first, gets, removes, and is per user', async () => {
    const storage = createMemoryStorage();
    const repo = createBoardRepository(storage, 'u1');
    const a = createBoard(null, 'A');
    const b = createBoard('de-a1-1', 'B');
    await repo.save(a);
    await new Promise((r) => setTimeout(r, 5));
    await repo.save({ ...b, strokes: [pen('s')] });
    const list = await repo.list();
    expect(list.map((x) => x.title)).toEqual(['B', 'A']);
    expect(list[0]).toMatchObject({ lessonId: 'de-a1-1', strokeCount: 1 });
    expect((await repo.get(b.id))!.strokes).toHaveLength(1);
    expect(await createBoardRepository(storage, 'u2').list()).toEqual([]);
    await repo.remove(a.id);
    expect((await repo.list()).map((x) => x.id)).toEqual([b.id]);
  });
  it('treats corrupt storage as empty and survives concurrent saves', async () => {
    const storage = createMemoryStorage();
    await storage.setItem('lughati.whiteboards.v1:u1', '{broken');
    const repo = createBoardRepository(storage, 'u1');
    expect(await repo.list()).toEqual([]);
    await Promise.all([repo.save(createBoard(null, '1')), repo.save(createBoard(null, '2')), repo.save(createBoard(null, '3'))]);
    expect(await repo.list()).toHaveLength(3);
  });
  it('refuses an oversized board', async () => {
    const repo = createBoardRepository(createMemoryStorage(), 'u1');
    const big = { ...createBoard(), strokes: Array.from({ length: 400 }, (_, i) => pen(`p${i}`, Array.from({ length: 1000 }, (_, j) => [j * 1.1, i * 1.1] as [number, number]))) };
    await expect(repo.save(big)).rejects.toThrow('board_too_large');
  });
});

describe('openLessonBoard', () => {
  it('creates one board per lesson and reopens it afterwards', async () => {
    const repo = createBoardRepository(createMemoryStorage(), 'u1');
    const first = await openLessonBoard(repo, 'de-a1-3', 'الأرقام');
    expect(await openLessonBoard(repo, 'de-a1-3', 'ignored')).toBe(first);
    expect(await openLessonBoard(repo, 'de-a1-4', 'Other')).not.toBe(first);
    const board = await repo.get(first);
    expect(board).toMatchObject({ lessonId: 'de-a1-3', title: 'الأرقام' });
  });
});

describe('text and tables', () => {
  const text: Stroke = { id: 't', kind: 'text', color: '#111111', width: 5, points: [{ x: 100, y: 100 }], text: 'مرحبا Hallo' };
  const table: Stroke = { id: 'tb', kind: 'table', color: '#111111', width: 2, points: [{ x: 0, y: 0 }, { x: 300, y: 200 }], rows: 2, cols: 3 };
  it('keeps text and table fields through save/load and rejects empty text', () => {
    const board = { ...createBoard(null, 'x'), strokes: [text, table] };
    expect(parseBoard(serializeBoard(board))!.strokes).toEqual([text, table]);
    const parsed = parseBoard({ v: 1, id: 'x', strokes: [{ ...text, text: '   ' }, { ...table, rows: 99, cols: 'x' }, { ...text, id: 't2', text: 'y'.repeat(500) }] })!;
    expect(parsed.strokes.map((s2) => s2.id)).toEqual(['tb', 't2']);
    expect(parsed.strokes[0]).toMatchObject({ rows: 3, cols: 3 });
    expect(parsed.strokes[1]!.text).toHaveLength(LIMITS.textLength);
  });
  it('erases text anywhere on its words and tables on their grid lines only', () => {
    expect(strokesHitBy([text], { x: 110, y: 110 }, 4)).toEqual(['t']);
    expect(strokesHitBy([text], { x: 100, y: 400 }, 4)).toEqual([]);
    expect(strokesHitBy([table], { x: 100, y: 100 }, 3)).toEqual(['tb']); // inner horizontal line at y = 100
    expect(strokesHitBy([table], { x: 200, y: 150 }, 3)).toEqual(['tb']); // inner vertical line at x = 200
    expect(strokesHitBy([table], { x: 50, y: 50 }, 3)).toEqual([]); // inside a cell
  });
});
