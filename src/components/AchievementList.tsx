import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ProgressBar } from '@/components/ProgressBar';
import { Icon, Text } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import type { AchievementStatus } from '@/utils/achievements';

interface AchievementListProps {
  achievements: AchievementStatus[];
}

/**
 * Achievements as a two-column grid: reached ones get the gold badge, the others show how far the
 * learner is (a bar plus "3 / 10"). The state is in the label too, never only in the colour.
 */
export function AchievementList({ achievements }: AchievementListProps) {
  const { t } = useTranslation();
  const { colors, radius, spacing } = useTheme();
  const unlocked = achievements.filter((a) => a.unlocked).length;

  return (
    <View style={{ gap: spacing.md }}>
      <View style={styles.header}>
        <Text variant="subheading" accessibilityRole="header">
          {t('achievements.title')}
        </Text>
        <Text variant="small" color="textSecondary">
          {t('achievements.summary', { unlocked, total: achievements.length })}
        </Text>
      </View>
      <View style={[styles.grid, { gap: spacing.md }]}>
        {achievements.map((achievement) => {
          const title = t(`achievements.items.${achievement.id}.title` as 'achievements.items.first-lesson.title');
          const description = t(`achievements.items.${achievement.id}.description` as 'achievements.items.first-lesson.description');
          const state = achievement.unlocked
            ? t('achievements.unlocked')
            : t('achievements.progress', { current: achievement.current, target: achievement.target });
          return (
            <View
              key={achievement.id}
              accessible
              accessibilityLabel={`${title}. ${description}. ${state}`}
              style={[
                styles.tile,
                {
                  gap: spacing.xs,
                  padding: spacing.md,
                  borderRadius: radius.lg,
                  backgroundColor: colors.surface,
                  borderColor: achievement.unlocked ? colors.gold : colors.border,
                  borderWidth: achievement.unlocked ? 2 : 1,
                },
              ]}
            >
              <View
                style={[
                  styles.badge,
                  { borderRadius: radius.pill, backgroundColor: achievement.unlocked ? colors.gold : colors.surfaceMuted },
                ]}
              >
                <Icon
                  name={achievement.unlocked ? achievement.icon : 'lock-closed-outline'}
                  size={22}
                  color={achievement.unlocked ? 'onGold' : 'textSecondary'}
                />
              </View>
              <Text variant="bodyStrong">{title}</Text>
              <Text variant="caption" color="textSecondary">
                {description}
              </Text>
              {achievement.unlocked ? (
                <Text variant="caption" color="primary">
                  {state}
                </Text>
              ) : (
                <View style={{ gap: spacing.xs }}>
                  <ProgressBar value={achievement.current / achievement.target} accessibilityLabel={state} />
                  <Text variant="caption" color="textSecondary">
                    {state}
                  </Text>
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  tile: { flexGrow: 1, flexBasis: '45%' },
  badge: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
