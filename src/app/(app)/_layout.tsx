import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/hooks/useTheme';
import { fontFamilies } from '@/theme/typography';
import { useLearningStore } from '@/store/learningStore';
import { getInAppAccess } from '@/utils/routing';

// Tabs are the base; language choice, lessons and Settings stack on top with a native header.
export default function AppLayout() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  // Guard values come from one testable policy instead of conditions scattered across screens.
  const profileLoaded = useLearningStore((s) => s.profileLoaded);
  const hasLanguageProfile = useLearningStore((s) => s.profile !== null);
  const access = getInAppAccess({ profileLoaded, hasLanguageProfile });

  // While the signed-in account's profile is still being read, no in-app screen is shown at
  // all: a deep link must neither flash a learning screen nor fall back to the wrong screen
  // before the access check has finished. A failed read resolves as "not chosen yet".
  if (!profileLoaded) return null;

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.heroStart },
        headerTintColor: colors.onHero,
        headerTitleStyle: { fontFamily: fontFamilies.semibold, color: colors.onHero },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      {/* Landing page of the password-reset e-mail: the link signs the user in, whatever the profile state. */}
      <Stack.Screen name="reset-password" options={{ title: t('auth.reset.title') }} />
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      </Stack.Protected>
      {/* Choosing a target language edits an existing profile, so it needs the full setup too. */}
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="language-selection" options={{ title: t('languageSelection.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canEditLanguages}>
        <Stack.Screen name="setup-languages" options={{ title: t('setupLanguages.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="lesson/[id]" options={{ title: t('lesson.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="ai/index" options={{ title: t('ai.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="ai/tutor" options={{ title: t('ai.features.tutor.title') }} />
        <Stack.Screen name="ai/board" options={{ title: t('ai.board.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="ai/speaking" options={{ title: t('ai.features.speaking.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="ai/writing" options={{ title: t('ai.features.writing.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="ai/quiz" options={{ title: t('ai.features.quiz.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="ai/pronunciation" options={{ title: t('ai.features.pronunciation.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="ai/planner" options={{ title: t('ai.features.planner.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="whiteboard/index" options={{ title: t('whiteboard.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="whiteboard/[id]" options={{ title: t('whiteboard.title') }} />
      </Stack.Protected>
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="settings" options={{ title: t('settings.title') }} />
      </Stack.Protected>
      {/* Reachable only from the admin button on Profile; the server re-checks the admin role on every call. */}
      <Stack.Protected guard={access.canSeeLearning}>
        <Stack.Screen name="admin" options={{ title: t('admin.title') }} />
      </Stack.Protected>
    </Stack>
  );
}
