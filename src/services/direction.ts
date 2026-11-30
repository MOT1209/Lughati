import { reloadAppAsync } from 'expo';
import { I18nManager, Platform } from 'react-native';

export type DirectionAction = 'none' | 'restart-required';

/** Pure decision: a restart is needed only when native layout direction differs from desired. */
export function getDirectionAction(currentIsRtl: boolean, desiredIsRtl: boolean): DirectionAction {
  return currentIsRtl === desiredIsRtl ? 'none' : 'restart-required';
}

/**
 * Asks React Native to use the desired layout direction. RN reads the flag at startup, so a
 * differing direction only takes effect after a reload (see TESTING.md for the Expo Go caveat).
 */
export function applyLayoutDirection(desiredIsRtl: boolean): DirectionAction {
  if (Platform.OS === 'web') {
    // The browser lays out from <html dir>; there is no native flag and no reload is needed.
    if (typeof document !== 'undefined') document.documentElement.dir = desiredIsRtl ? 'rtl' : 'ltr';
    return 'none';
  }
  // Always store the desired direction. `isRTL` only changes after a reload, so after switching
  // ar -> en -> ar without restarting it still reads RTL; skipping the call then would leave the
  // stored LTR flag from the first switch and the next launch would lay Arabic out LTR.
  I18nManager.allowRTL(desiredIsRtl);
  I18nManager.forceRTL(desiredIsRtl);
  return getDirectionAction(I18nManager.isRTL, desiredIsRtl);
}

/**
 * Reloads the JS bundle so the native direction flag set above takes effect. `reloadAppAsync`
 * (from `expo`) works in release and debug builds; `DevSettings.reload` is a no-op when
 * `__DEV__` is false, so it must not be used here. Resolves false if the reload was refused.
 */
export async function reloadApp(): Promise<boolean> {
  try {
    await reloadAppAsync('Layout direction changed');
    return true;
  } catch {
    return false;
  }
}
