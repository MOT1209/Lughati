import { Alert } from 'react-native';

import type { ShowAlert } from './dialog.types';

/** Native: the system alert, arguments passed through untouched. (Web uses `dialog.web.ts`: RN-web's Alert does nothing.) */
export const showAlert: ShowAlert = (...args) => {
  Alert.alert(...args);
};
