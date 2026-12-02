import { boardBounds, eraseAlong, eraseAt, fitView, IDENTITY_VIEW, isVisible, pinchView, toWorld, topStrokeAt, zoomAt } from './geometry';
import type { Stroke } from './model';
import { boardReducer, initialBoardState } from './reducer';

const pen = (id: string, points: [number, number][], width = 2): Stroke => ({ id, kind: 'pen', color: '#111111', width, points: points.map(([x, y]) => ({ x, y })) });
const rect = (id: string, a: [number, number], b: [number, number]): Stroke => ({ id, kind: 'rect', color: '#111111', width: 2, points: [{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }] });
const ids = () => {
  let n = 0;
  return () => `n${(n += 1)}`;
};

describe('whiteboard view', () => {
  it('keeps the view as it is when the drawing already fits', () => {
    expect(fitView(boardBounds([rect('a', [10, 10], [100, 100])]), { width: 300, height: 400 })).toEqual(IDENTITY_VIEW);
    expect(fitView(null, { width: 300, height: 400 })).toEqual(IDENTITY_VIEW);
  });

  it('zooms out so a drawing made on a bigger screen is fully visible (no cropping)', () => {
    const strokes = [rect('a', [0, 0], [600, 900])];
    const size = { width: 300, height: 400 };
    const view = fitView(boardBounds(strokes), size);
    expect(view.scale).toBeLessThan(1);
    expect(isVisible(view, boardBounds(strokes)!, size)).toBe(true);
  });

  it('zooms around a fixed point, and a pinch follows the fingers', () => {
    const focus = { x: 100, y: 100 };
    const zoomed = zoomAt(IDENTITY_VIEW, 2, focus);
    expect(zoomed.scale).toBe(2);
    expect(toWorld(zoomed, focus)).toEqual(focus); // the point under the fingers stays put
    const pinched = pinchView(IDENTITY_VIEW, { mid: { x: 50, y: 50 }, distance: 100 }, { mid: { x: 80, y: 50 }, distance: 50 });
    expect(pinched.scale).toBe(0.5);
    expect(toWorld(pinched, { x: 80, y: 50 })).toEqual({ x: 50, y: 50 });
    expect(zoomAt(IDENTITY_VIEW, 100, focus).scale).toBe(4); // clamped
  });
});

describe('whiteboard selection and eraser', () => {
  it('picks the top-most stroke under the finger', () => {
    const strokes = [pen('under', [[0, 50], [100, 50]]), pen('over', [[50, 0], [50, 100]])];
    expect(topStrokeAt(strokes, { x: 50, y: 50 }, 5)).toBe('over');
    expect(topStrokeAt(strokes, { x: 10, y: 52 }, 5)).toBe('under');
    expect(topStrokeAt(strokes, { x: 90, y: 90 }, 5)).toBeNull();
  });

  it('cuts a free-hand stroke in two where the eraser passes, even mid-segment', () => {
    const line = pen('a', [[0, 0], [200, 0]]);
    const after = eraseAt([line], { x: 100, y: 0 }, 10, ids());
    expect(after).toHaveLength(2);
    expect(Math.max(...after[0]!.points.map((p) => p.x))).toBeLessThan(100);
    expect(Math.min(...after[1]!.points.map((p) => p.x))).toBeGreaterThan(100);
  });

  it('removes shapes whole, and returns the same array when nothing is touched', () => {
    const strokes = [rect('r', [0, 0], [50, 50])];
    expect(eraseAt(strokes, { x: 0, y: 25 }, 5, ids())).toEqual([]);
    expect(eraseAt(strokes, { x: 200, y: 200 }, 5, ids())).toBe(strokes);
  });

  it('erases along a fast movement, not only at its ends', () => {
    const strokes = [pen('v', [[100, 0], [100, 200]])];
    const after = eraseAlong(strokes, { x: 0, y: 100 }, { x: 200, y: 100 }, 5, ids());
    expect(after).toHaveLength(2);
  });
});

describe('whiteboard reducer: move, replace, addMany', () => {
  it('moves one stroke and can undo it', () => {
    let state = initialBoardState([pen('a', [[0, 0], [10, 0]])]);
    state = boardReducer(state, { type: 'move', id: 'a', dx: 5, dy: 7 });
    expect(state.strokes[0]!.points[0]).toEqual({ x: 5, y: 7 });
    state = boardReducer(state, { type: 'undo' });
    expect(state.strokes[0]!.points[0]).toEqual({ x: 0, y: 0 });
    expect(boardReducer(state, { type: 'move', id: 'missing', dx: 1, dy: 1 })).toBe(state);
  });

  it('applies an eraser result and adds many strokes as one undo step', () => {
    let state = initialBoardState([pen('a', [[0, 0], [10, 0]])]);
    state = boardReducer(state, { type: 'replace', strokes: [] });
    expect(state.strokes).toEqual([]);
    state = boardReducer(state, { type: 'addMany', strokes: [pen('b', [[0, 0], [1, 1]]), pen('c', [[0, 0], [1, 1]])] });
    expect(state.strokes.map((s) => s.id)).toEqual(['b', 'c']);
    state = boardReducer(state, { type: 'undo' });
    expect(state.strokes).toEqual([]);
  });
});
