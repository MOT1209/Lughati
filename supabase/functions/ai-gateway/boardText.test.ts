import * as app from '../../../src/features/whiteboard/boardText';
import { BOARD_TEXT, charsPerLine, clusters, estimateWidth, placeText, visibleLength, type PlacedText, type TextSize } from './boardText.ts';
import { validateBoard } from './schemas.ts';

const { width: W, height: H, margin: M, font, descentEm } = BOARD_TEXT;

/** Every glyph of every line is inside the board margins (generous width estimate, descenders included). */
function expectInside(lines: PlacedText[]) {
  for (const l of lines) {
    const fs = font[l.size];
    expect(l.x).toBeGreaterThanOrEqual(M);
    expect(l.y).toBeGreaterThanOrEqual(M);
    expect(l.x + estimateWidth(l.text, l.size)).toBeLessThanOrEqual(W - M + 0.5);
    expect(l.y + fs * (1 + descentEm)).toBeLessThanOrEqual(H - M + 0.5);
  }
}

const ARABIC_LONG = 'المفعول به في الألمانية يغيّر أداة التعريف من der إلى den مع الأسماء المذكّرة فقط، أما المؤنث والمحايد فلا يتغيران أبداً';

describe('board text placement (shared rule)', () => {
  it('keeps text near the top edge inside the margin', () => {
    expect(placeText(0, 0, 'der Hund', 'm')).toEqual([{ x: M, y: M, text: 'der Hund', size: 'm' }]);
  });

  it('moves text at the bottom edge up so its descenders stay visible, for every size', () => {
    for (const size of ['s', 'm', 'l'] as TextSize[]) {
      const lines = placeText(10, H, 'جملة', size);
      expect(lines).toHaveLength(1);
      expectInside(lines);
    }
  });

  it('moves text at the right edge to the left instead of clipping it', () => {
    const [line] = placeText(W, 100, 'Ich sehe den Hund', 'm');
    expectInside([line!]);
    expect(line!.size).toBe('m');
  });

  it('leaves short German and English text where the tutor put it', () => {
    expect(placeText(40, 40, 'der → den', 'l')).toEqual([{ x: 40, y: 40, text: 'der → den', size: 'l' }]);
    expect(placeText(300, 200, 'the dog', 's')).toEqual([{ x: 300, y: 200, text: 'the dog', size: 's' }]);
  });

  it('makes a line that is too wide smaller before splitting it', () => {
    const text = 'x'.repeat(charsPerLine('l') + 3);
    expect(placeText(0, 0, text, 'l')).toEqual([expect.objectContaining({ size: 'm', text })]);
  });

  it('splits long Arabic text into lines of the small size, all inside the board', () => {
    const lines = placeText(500, 760, ARABIC_LONG, 'l');
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.length).toBeLessThanOrEqual(BOARD_TEXT.maxLines);
    expect(lines.every((l) => l.size === 's')).toBe(true);
    // Words stay whole and in order.
    expect(ARABIC_LONG.startsWith(lines.map((l) => l.text).join(' '))).toBe(true);
    expectInside(lines);
  });

  it('does not count Arabic vowel marks as width', () => {
    expect(visibleLength('كَتَبَ')).toBe(3);
    expect(visibleLength('der')).toBe(3);
  });

  it('cuts a single word longer than a line', () => {
    const lines = placeText(0, 0, 'a'.repeat(charsPerLine('s') * 2 + 5), 's');
    expect(lines.map((l) => l.text.length)).toEqual([charsPerLine('s'), charsPerLine('s'), 5]);
    expectInside(lines);
  });

  it('keeps wide Latin text inside, measured with the real widest glyph of the font (Cairo Bold W ≈ 0.90 em)', () => {
    const CAIRO_BOLD_W = 0.9;
    for (const size of ['s', 'm', 'l'] as TextSize[]) {
      const lines = placeText(W, 100, 'W'.repeat(20), size);
      for (const l of lines) expect(l.x + visibleLength(l.text) * CAIRO_BOLD_W * font[l.size]).toBeLessThanOrEqual(W - M);
    }
  });

  it('never separates an Arabic vowel mark from its letter when cutting a long word', () => {
    const word = 'ب'.repeat(60) + 'َب';
    expect(clusters('بَب')).toEqual(['بَ', 'ب']);
    const lines = placeText(0, 0, word, 's');
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.map((l) => l.text).join('')).toBe(word);
    for (const l of lines) expect(l.text.startsWith('َ')).toBe(false);
    expectInside(lines);
  });

  it('gives nothing for empty text', () => {
    expect(placeText(10, 10, '   ', 'm')).toEqual([]);
  });

  it('keeps any position, size and length inside the board, identically in the app and the gateway', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const words = ['der', 'den', 'Hund', 'المفعول', 'به', 'كَتَبَ', 'Akkusativ', '→', 'sehr', 'langes', 'Wort'];
    for (let i = 0; i < 300; i += 1) {
      const text = Array.from({ length: 1 + Math.floor(rnd() * 30) }, () => words[Math.floor(rnd() * words.length)]).join(' ');
      const size = (['s', 'm', 'l'] as TextSize[])[Math.floor(rnd() * 3)]!;
      const [x, y] = [Math.round(rnd() * W), Math.round(rnd() * H)];
      const lines = placeText(x, y, text, size);
      expectInside(lines);
      expect(app.placeText(x, y, text, size)).toEqual(lines);
    }
    expect(app.BOARD_TEXT).toEqual(BOARD_TEXT);
  });
});

describe('validateBoard text', () => {
  it('places text items inside the board and keeps several text items apart', () => {
    const v = validateBoard({
      title: 't',
      steps: [{ say: 'x', items: [{ t: 'text', x: 590, y: 800, text: 'den Hund', size: 'l' }, { t: 'text', x: 40, y: 40, text: 'der Hund' }] }],
    });
    const items = v!.steps[0]!.items as unknown as PlacedText[];
    expect(items).toHaveLength(2);
    expectInside(items);
    expect(items[1]).toMatchObject({ x: 40, y: 40, size: 'm' });
  });
});
