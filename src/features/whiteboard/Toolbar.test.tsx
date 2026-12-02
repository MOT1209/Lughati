import { fireEvent, render, screen } from '@testing-library/react-native';

import { setUiLocale } from '@/i18n';
import { isolateLtr } from '@/utils/bidi';

import type { Tool } from './model';
import { Toolbar } from './Toolbar';

const noop = () => undefined;
const props = (tool: Tool, hint?: string) => ({
  tool,
  color: '#111111',
  width: 5,
  canUndo: false,
  canRedo: false,
  onTool: noop,
  table: { rows: 3, cols: 3 },
  onTable: noop,
  onColor: noop,
  onWidth: noop,
  onUndo: noop,
  onRedo: noop,
  onClear: noop,
  onZoomIn: noop,
  onZoomOut: noop,
  onFit: noop,
  hint,
});

beforeAll(() => setUiLocale('en'));

describe('Whiteboard Toolbar', () => {
  it('keeps the options row in place for every tool, so the paper never moves', async () => {
    for (const tool of ['pen', 'table', 'text'] as Tool[]) {
      await render(<Toolbar {...props(tool, tool === 'text' ? 'Tap the board' : undefined)} />);
      expect(screen.getByTestId('whiteboard-options')).toHaveStyle({ minHeight: 48 });
    }
  });

  it('shows the hint in the options row', async () => {
    await render(<Toolbar {...props('text', 'Tap the board')} />);
    expect(screen.getByText('Tap the board')).toBeTruthy();
  });

  it('shows table sizes left to right, also in Arabic', async () => {
    await render(<Toolbar {...props('table')} />);
    expect(screen.getByText(isolateLtr('4 × 3'))).toBeTruthy();
  });

  it('offers deleting the selected item with the select tool', async () => {
    const onDeleteSelected = jest.fn();
    await render(<Toolbar {...props('select')} selected onDeleteSelected={onDeleteSelected} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete item' }));
    expect(onDeleteSelected).toHaveBeenCalledTimes(1);
  });

  it('shows the zoom buttons, and the lesson words button only on a lesson board', async () => {
    const onFit = jest.fn();
    await render(<Toolbar {...props('pen')} onFit={onFit} />);
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add the lesson words' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Show all' }));
    expect(onFit).toHaveBeenCalledTimes(1);
    await render(<Toolbar {...props('pen')} onLessonWords={noop} />);
    expect(screen.getByRole('button', { name: 'Add the lesson words' })).toBeTruthy();
  });
});
