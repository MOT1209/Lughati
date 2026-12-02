import { useRef, useState } from 'react';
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
import type { LanguageCode } from '@/types';
import { localize } from '@/utils/localize';

/**
 * One save chain per account and language, shared by every picker instance: a picker that
 * unmounted (language switched and back) cannot have an older save land after a newer one.
 */
const saveChains = new Map<string, Promise<void>>();
function enqueueSave(key: string, task: () => Promise<void>): void {
  const next = (saveChains.get(key) ?? Promise.resolve()).then(task, task);
  saveChains.set(
    key,
    next.catch(() => undefined),
  );
}

/** The goals offered, in minutes per day. A different saved goal (another device, older data) is shown too. */
export const DAILY_GOAL_OPTIONS = [5, 10, 15, 20, 30] as const;

/**
 * Daily study goal for the language being learned (goals are per language, like progress). Saving
 * goes through the plans repository, so the goal syncs and Home's goal ring follows at once.
 * Renders nothing until a language has been chosen.
 */
export function DailyGoalSetting() {
  const userId = useAuthStore((s) => s.session?.user.id ?? '');
  const target = useLearningStore((s) => s.profile?.target ?? null);
  if (!target) return null;
  // Keyed by account and language: switching either starts from that pair's saved goal, and a
  // save still pending for the previous pair can no longer change what is shown.
  return <GoalPicker key={`${userId}:${target}`} userId={userId} target={target} />;
}

function GoalPicker({ userId, target }: { userId: string; target: LanguageCode }) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const { locale } = useUiLocale();
  const notifyProgressChanged = useLearningStore((s) => s.notifyProgressChanged);
  const [chosen, setChosen] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  // Saves run one after another (enqueueSave); a failure shows the stored goal again, and only
  // the latest choice may change what is shown.
  const confirmed = useRef<number | null>(null);
  const latest = useRef(0);

  const data = useAsyncData(async () => {
    const repos = getRepositories();
    const [plan, language] = await Promise.all([repos.plans.get(userId, target), repos.languages.getByCode(target)]);
    return { goal: plan.dailyGoalMinutes, language };
  }, [userId, target]);

  if (data.status !== 'success') return null;

  const goal = chosen ?? data.data.goal;
  const options = [...new Set<number>([...DAILY_GOAL_OPTIONS, goal])].sort((a, b) => a - b);

  const onChange = (value: string) => {
    const minutes = Number(value);
    const request = ++latest.current;
    const fallback = data.data.goal;
    setChosen(minutes);
    setFailed(false);
    enqueueSave(`${userId}:${target}`, async () => {
      try {
        const saved = await getRepositories().plans.setDailyGoal(userId, target, minutes);
        confirmed.current = saved.dailyGoalMinutes;
        notifyProgressChanged();
        if (request === latest.current) setChosen(saved.dailyGoalMinutes);
      } catch {
        if (request !== latest.current) return;
        setFailed(true);
        // Show what is really stored: an earlier picker of this pair may have saved a goal this
        // one never saw. If even reading fails, fall back to what this picker knows.
        let stored = confirmed.current ?? fallback;
        try {
          stored = (await getRepositories().plans.get(userId, target)).dailyGoalMinutes;
        } catch {
          // keep the fallback
        }
        if (request === latest.current) setChosen(stored);
      }
    });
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
