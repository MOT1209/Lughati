import { showAlert } from './dialog.web';

describe('showAlert (web)', () => {
  const win = globalThis as unknown as { window?: { confirm: jest.Mock; alert: jest.Mock } };
  beforeEach(() => {
    win.window = { confirm: jest.fn(), alert: jest.fn() };
  });
  afterEach(() => {
    delete win.window;
  });

  const buttons = () => {
    const stay = jest.fn();
    const leave = jest.fn();
    return { stay, leave, list: [{ text: 'Stay', style: 'cancel' as const, onPress: stay }, { text: 'Leave', style: 'destructive' as const, onPress: leave }] };
  };

  it('runs the action when the user confirms', () => {
    const b = buttons();
    win.window!.confirm.mockReturnValue(true);
    showAlert('Leave?', 'Answers are lost', b.list);
    expect(win.window!.confirm).toHaveBeenCalledWith('Leave?\n\nAnswers are lost');
    expect(b.leave).toHaveBeenCalled();
    expect(b.stay).not.toHaveBeenCalled();
  });

  it('runs the cancel button when the user declines', () => {
    const b = buttons();
    win.window!.confirm.mockReturnValue(false);
    showAlert('Leave?', undefined, b.list);
    expect(b.stay).toHaveBeenCalled();
    expect(b.leave).not.toHaveBeenCalled();
  });

  it('shows a plain notice for no or one button', () => {
    const ok = jest.fn();
    showAlert('Done', 'Saved');
    showAlert('Done', undefined, [{ text: 'OK', onPress: ok }]);
    expect(win.window!.alert).toHaveBeenCalledTimes(2);
    expect(ok).toHaveBeenCalled();
  });
});
