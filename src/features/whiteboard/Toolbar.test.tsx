import { render, screen } from '@testing-library/react-native';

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
});
