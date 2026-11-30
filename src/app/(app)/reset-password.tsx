import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Input, Screen, Text } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import { AuthError } from '@/services/auth';
import { useAuthStore } from '@/store/authStore';
import { ROUTES } from '@/utils/routing';
import { validatePassword, validatePasswordMatch, type FieldError } from '@/utils/validation';

export default function ResetPassword() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const router = useRouter();
  const updatePassword = useAuthStore((s) => s.updatePassword);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<{ password?: FieldError; confirmation?: FieldError }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const onSubmit = async () => {
    const found = { password: validatePassword(password) ?? undefined, confirmation: validatePasswordMatch(password, confirmation) ?? undefined };
    setErrors(found);
    setSubmitError(null);
    if (found.password || found.confirmation) return;
    setLoading(true);
    try {
      await updatePassword(password);
      setDone(true);
    } catch (e) {
      setSubmitError(t(`auth.errors.${e instanceof AuthError ? e.code : 'unknown'}`));
    }
    setLoading(false);
  };

  return (
    <Screen edges={['bottom']}>
      <View style={{ gap: spacing.lg }}>
        <Text variant="title" accessibilityRole="header">
          {t('auth.reset.title')}
        </Text>
        <Text color="textSecondary">{t('auth.reset.subtitle')}</Text>
        <Input
          label={t('auth.fields.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          error={errors.password ? t(errors.password.key, errors.password.params) : undefined}
        />
        <Input
          label={t('auth.fields.confirmPassword')}
          value={confirmation}
          onChangeText={setConfirmation}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="done"
          onSubmitEditing={onSubmit}
          error={errors.confirmation ? t(errors.confirmation.key, errors.confirmation.params) : undefined}
        />
        {done ? <Text accessibilityLiveRegion="polite">{t('auth.reset.done')}</Text> : null}
        {submitError ? (
          <Text color="error" accessibilityLiveRegion="polite">
            {submitError}
          </Text>
        ) : null}
        {done ? (
          <Button title={t('auth.reset.continue')} onPress={() => router.replace(ROUTES.splash)} />
        ) : (
          <Button title={t('auth.reset.submit')} onPress={onSubmit} loading={loading} />
        )}
      </View>
    </Screen>
  );
}
