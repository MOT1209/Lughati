import { asBoardLesson, BOARD_SIZE, itemStrokes, lessonStrokes } from './boardLesson';
import { INK_COLORS } from './model';

const ids = () => {
  let n = 0;
  return () => `t${n++}`;
};

describe('board lessons from the tutor', () => {
  it('reads a lesson defensively: clamps to the board, drops broken items and empty steps', () => {
    const lesson = asBoardLesson({
      title: 'Akkusativ',
      steps: [
        { say: 'Erst der Artikel.', items: [{ t: 'text', x: -5, y: 9999, text: ' den Hund ', color: 'teal', size: 'l' }, { t: 'star' }, { t: 'rect', x: 1, y: 1, w: 'big', h: 2 }] },
        { say: '   ', items: [{ t: 'text', x: 1, y: 1, text: 'lost' }] },
        { say: 'Dann ein Pfeil.', items: [{ t: 'arrow', x1: 10, y1: 10, x2: 100, y2: 10, color: 'purple' }] },
      ],
    });
    expect(lesson).toEqual({
      title: 'Akkusativ',
      steps: [
        { say: 'Erst der Artikel.', items: [{ t: 'text', x: 0, y: BOARD_SIZE.height, text: 'den Hund', color: 'teal', size: 'l' }] },
        { say: 'Dann ein Pfeil.', items: [{ t: 'arrow', x1: 10, y1: 10, x2: 100, y2: 10, color: 'ink' }] },
      ],
    });
    expect(asBoardLesson({ steps: [{ say: 'words only', items: [] }] })).toBeNull();
    expect(asBoardLesson('nope')).toBeNull();
  });

  it('turns items into ordinary board strokes with unique ids', () => {
    const id = ids();
    const [text] = itemStrokes({ t: 'text', x: 20, y: 30, text: 'der', color: 'red', size: 'm' }, id);
    expect(text).toMatchObject({ kind: 'text', color: INK_COLORS[2], points: [{ x: 20, y: 30 }], text: 'der' });
    const [rect] = itemStrokes({ t: 'rect', x: 10, y: 10, w: 100, h: 50, color: 'gold' }, id);
    expect(rect).toMatchObject({ kind: 'rect', points: [{ x: 10, y: 10 }, { x: 110, y: 60 }] });
    const arrow = itemStrokes({ t: 'arrow', x1: 0, y1: 0, x2: 100, y2: 0, color: 'blue' }, id);
    expect(arrow).toHaveLength(3); // the shaft and two head strokes, all ending at the tip
    expect(arrow.every((s) => s.kind === 'line')).toBe(true);
    expect(arrow[1]!.points[0]).toEqual({ x: 100, y: 0 });
    expect(arrow[1]!.points[1]!.x).toBeLessThan(100);
    expect(new Set([text, rect, ...arrow].map((s) => s!.id)).size).toBe(5);
  });

  it('groups strokes per step', () => {
    const lesson = asBoardLesson({ steps: [{ say: 'a', items: [{ t: 'line', x1: 0, y1: 0, x2: 9, y2: 9 }] }, { say: 'b', items: [{ t: 'arrow', x1: 0, y1: 0, x2: 9, y2: 0 }] }] })!;
    expect(lessonStrokes(lesson, ids()).map((s) => s.length)).toEqual([1, 3]);
  });
});
