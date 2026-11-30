import type { ShowAlert } from './dialog.types';

/**
 * Web: `react-native-web`'s `Alert.alert` is an empty stub, so confirmations would silently never
 * appear (account deletion, leaving a lesson). The browser's own dialogs are used instead:
 * `confirm` for a choice, `alert` for a notice. With two or more buttons the first non-cancel
 * button is the "OK" action and the cancel button (or nothing) is "Cancel".
 */
export const showAlert: ShowAlert = (title, message, buttons = []) => {
  const text = message ? `${title}\n\n${message}` : title;
  const cancel = buttons.find((b) => b.style === 'cancel');
  const action = buttons.find((b) => b.style !== 'cancel');
  if (buttons.length >= 2 && action) {
    const ok = typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(text) : false;
    (ok ? action : cancel)?.onPress?.();
    return;
  }
  if (typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(text);
  buttons[0]?.onPress?.();
};
