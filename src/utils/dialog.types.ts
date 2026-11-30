import type { AlertButton } from 'react-native';

/** Same shape as `Alert.alert`: a title, an optional message and up to a few buttons. */
export type DialogButton = Pick<AlertButton, 'text' | 'onPress' | 'style'>;
export type ShowAlert = (title: string, message?: string, buttons?: DialogButton[], options?: { cancelable?: boolean }) => void;
