import { Redirect, usePathname, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button, Screen, Text } from '@/components/ui';
import { useAuthStore } from '@/store/authStore';
import { appPathFrom, pendingRoute } from '@/utils/pendingRoute';
import { ROUTES } from '@/utils/routing';

// Unknown URLs (mostly a browser concern): a localized page instead of the router's English default.
// A signed-out visitor who opened a real app page lands here too (protected routes do not exist for
// them): that address goes to the splash, which remembers it and returns there after sign-in.
export default function NotFound() {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const signedOut = useAuthStore((s) => s.session === null);
  // usePathname() may or may not include the web base path (/app): compare both forms.
  const asked = appPathFrom(pathname, process.env.EXPO_BASE_URL ?? '') ?? pathname;
  if (signedOut && pendingRoute.isPending(asked)) return <Redirect href={ROUTES.splash} />;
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
