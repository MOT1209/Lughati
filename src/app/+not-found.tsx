import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button, Screen, Text } from '@/components/ui';
import { ROUTES } from '@/utils/routing';

// Unknown URLs (mostly a browser concern): a localized page instead of the router's English default.
export default function NotFound() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Screen contentStyle={{ justifyContent: 'center' }}>
      <Text variant="title" accessibilityRole="header">
        {t('common.notFoundTitle')}
      </Text>
      <Text color="textSecondary">{t('common.notFoundMessage')}</Text>
      <Button title={t('common.notFoundAction')} onPress={() => router.replace(ROUTES.splash)} />
    </Screen>
  );
}
