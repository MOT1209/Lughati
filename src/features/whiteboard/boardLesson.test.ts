import { asBoardLesson, BOARD_SIZE, itemStrokes, lessonStrokes } from './boardLesson';
import { BOARD_TEXT, estimateWidth } from './boardText';
import { INK_COLORS, textSize } from './model';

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
        { say: 'Erst der Artikel.', items: [{ t: 'text', x: 12, y: 721, text: 'den Hund', color: 'teal', size: 'l' }] },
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

describe('board lesson text stays on the board (docs/STABILIZATION_AUDIT.md T1)', () => {
  const textItem = (x: number, y: number, text: string, size: 's' | 'm' | 'l') => asBoardLesson({ steps: [{ say: 'a', items: [{ t: 'text', x, y, text, size }] }] })!;

  it('draws each size with the font size the placement rule assumes', () => {
    for (const size of ['s', 'm', 'l'] as const) {
      const [stroke] = lessonStrokes(textItem(40, 40, 'Hund', size), ids())[0]!;
      expect(textSize(stroke!.width)).toBe(BOARD_TEXT.font[size]);
    }
  });

  it('moves text sent at the bottom-right corner inside the board (also from an older gateway)', () => {
    const [stroke] = lessonStrokes(textItem(600, 800, 'den Hund', 'l'), ids())[0]!;
    const size = textSize(stroke!.width);
    const p = stroke!.points[0]!;
    // The canvas draws the baseline at y + size; descenders reach below it.
    expect(p.y + size * (1 + BOARD_TEXT.descentEm)).toBeLessThanOrEqual(BOARD_SIZE.height);
    expect(p.x + estimateWidth('den Hund', 'l')).toBeLessThanOrEqual(BOARD_SIZE.width);
    expect(size).toBe(BOARD_TEXT.font.l);
  });

  it('splits a long Arabic text into several text strokes, one per line', () => {
    const long = 'هذه جملة عربية طويلة جداً تشرح قاعدة المفعول به في اللغة الألمانية خطوة بخطوة مع أمثلة كثيرة';
    const strokes = lessonStrokes(textItem(20, 20, long, 'm'), ids())[0]!;
    expect(strokes.length).toBeGreaterThan(1);
    expect(strokes.every((s) => s.kind === 'text')).toBe(true);
    expect(strokes.map((s) => s.text).join(' ')).toBe(long);
    const ys = strokes.map((s) => s.points[0]!.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  });

  it('drops empty text and keeps the other items', () => {
    const lesson = asBoardLesson({ steps: [{ say: 'a', items: [{ t: 'text', x: 1, y: 1, text: '  ' }, { t: 'line', x1: 0, y1: 0, x2: 9, y2: 9 }] }] })!;
    expect(lesson.steps[0]!.items.map((i) => i.t)).toEqual(['line']);
  });
});
