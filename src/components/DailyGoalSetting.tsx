import { useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { SegmentedControl } from '@/components/SegmentedControl';
import { Text } from '@/components/ui';
import { useAsyncData } from '@/hooks/useAsyncData';
import { useTheme } from '@/hooks/useTheme';
import { useUiLocale } from '@/hooks/useUiLocale';
import { getRepositories } from '@/services/repositories';
import { useAuthStore } from '@/store/authStore';
import { useLearningStore } from '@/store/learningStore';
import { localize } from '@/utils/localize';

/** The goals offered, in minutes per day. A different saved goal (another device, older data) is shown too. */
export const DAILY_GOAL_OPTIONS = [5, 10, 15, 20, 30] as const;

/**
 * Daily study goal for the language being learned (goals are per language, like progress). Saving
 * goes through the plans repository, so the goal syncs and Home's goal ring follows at once.
 * Renders nothing until a language has been chosen.
 */
export function DailyGoalSetting() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const { locale } = useUiLocale();
  const userId = useAuthStore((s) => s.session?.user.id ?? '');
  const target = useLearningStore((s) => s.profile?.target ?? null);
  const notifyProgressChanged = useLearningStore((s) => s.notifyProgressChanged);
  const [chosen, setChosen] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  const data = useAsyncData(async () => {
    if (!target) return null;
    const repos = getRepositories();
    const [plan, language] = await Promise.all([repos.plans.get(userId, target), repos.languages.getByCode(target)]);
    return { goal: plan.dailyGoalMinutes, language };
  }, [userId, target]);

  if (data.status !== 'success' || !data.data || !target) return null;

  const goal = chosen ?? data.data.goal;
  const options = [...new Set<number>([...DAILY_GOAL_OPTIONS, goal])].sort((a, b) => a - b);

  const onChange = async (value: string) => {
    const minutes = Number(value);
    const previous = goal;
    setChosen(minutes);
    setFailed(false);
    try {
      const saved = await getRepositories().plans.setDailyGoal(userId, target, minutes);
      setChosen(saved.dailyGoalMinutes);
      notifyProgressChanged();
    } catch {
      setChosen(previous);
      setFailed(true);
    }
  };

  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="small" color="textSecondary">
        {t('settings.dailyGoalHint', { language: data.data.language ? localize(data.data.language.name, locale) : target })}
      </Text>
      <SegmentedControl<string>
        accessibilityLabel={t('settings.dailyGoal')}
        value={String(goal)}
        onChange={onChange}
        options={options.map((minutes) => ({ value: String(minutes), label: t('settings.dailyGoalMinutes', { minutes }) }))}
      />
      {failed ? (
        <Text variant="small" color="error" accessibilityLiveRegion="polite">
          {t('settings.dailyGoalFailed')}
        </Text>
      ) : null}
    </View>
  );
}
