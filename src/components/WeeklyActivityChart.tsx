import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Card, Text } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import type { DayMinutes } from '@/utils/weeklyActivity';

const PLOT_HEIGHT = 112;
/** Bars stay thin however wide the screen is. */
const BAR_MAX_WIDTH = 22;
/** Rounded data end; the baseline end stays square. */
const BAR_RADIUS = 4;

interface WeeklyActivityChartProps {
  days: DayMinutes[];
  today: string;
  goalMinutes: number;
}

/**
 * Minutes studied on each of the last seven days: one series, so one hue (primary), thin bars
 * rounded at the top and anchored to a single baseline, and a dashed reference line at the daily
 * goal. Values are not printed on every bar: tapping a day (today by default) shows its minutes in
 * the caption, and every bar announces its day and minutes to screen readers.
 */
export function WeeklyActivityChart({ days, today, goalMinutes }: WeeklyActivityChartProps) {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();
  const [selected, setSelected] = useState(today);

  const total = days.reduce((sum, d) => sum + d.minutes, 0);
  const activeDays = days.filter((d) => d.minutes > 0).length;
  const goal = Number.isFinite(goalMinutes) && goalMinutes > 0 ? goalMinutes : 0;
  const scale = Math.max(goal, ...days.map((d) => d.minutes), 1);
  const dayName = (d: DayMinutes) => (d.day === today ? t('progress.today') : t(`progress.weekday${d.weekday}` as 'progress.weekday0'));
  const current = days.find((d) => d.day === selected) ?? days[days.length - 1];

  return (
    <Card style={{ gap: spacing.md }}>
      <View style={{ gap: spacing.xs }}>
        <Text variant="subheading" accessibilityRole="header">
          {t('progress.weekTitle')}
        </Text>
        <Text variant="small" color="textSecondary">
          {t('progress.weekMinutes', { count: total })} · {t('progress.activeDays', { count: activeDays })}
        </Text>
      </View>

      <View style={[styles.legendRow, { gap: spacing.md }]}>
        {current ? (
          <Text variant="bodyStrong" accessibilityLiveRegion="polite" style={styles.flex}>
            {t('progress.dayMinutes', { day: dayName(current), count: current.minutes })}
          </Text>
        ) : null}
        {/* The goal is named here, outside the plot, so its label never sits on a bar. */}
        {goal > 0 ? (
          <View style={[styles.legendRow, { gap: spacing.xs }]}>
            <View style={[styles.legendSwatch, { borderColor: colors.gold }]} />
            <Text variant="caption" color="textSecondary">
              {t('progress.goalLine', { count: goal })}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={{ height: PLOT_HEIGHT }} accessibilityLabel={t('progress.chartLabel')}>
        {goal > 0 ? (
          <View pointerEvents="none" style={[styles.goal, { bottom: (goal / scale) * PLOT_HEIGHT, borderColor: colors.gold }]} />
        ) : null}
        <View style={[styles.bars, { borderBottomColor: colors.border }]}>
          {days.map((d) => {
            const isSelected = d.day === current?.day;
            const height = d.minutes > 0 ? Math.max(4, (d.minutes / scale) * PLOT_HEIGHT) : 0;
            return (
              <Pressable
                key={d.day}
                onPress={() => setSelected(d.day)}
                accessibilityRole="button"
                accessibilityLabel={t('progress.dayMinutes', { day: dayName(d), count: d.minutes })}
                accessibilityState={{ selected: isSelected }}
                style={styles.column}
              >
                <View
                  style={{
                    width: '60%',
                    maxWidth: BAR_MAX_WIDTH,
                    height,
                    backgroundColor: colors.primary,
                    opacity: isSelected ? 1 : 0.55,
                    borderTopLeftRadius: BAR_RADIUS,
                    borderTopRightRadius: BAR_RADIUS,
                  }}
                />
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.labels} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {days.map((d) => (
          <Text
            key={d.day}
            variant="caption"
            color={d.day === current?.day ? 'text' : 'textSecondary'}
            style={styles.label}
            numberOfLines={1}
          >
            {dayName(d)}
          </Text>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  bars: { position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, flexDirection: 'row', alignItems: 'flex-end', borderBottomWidth: 1 },
  column: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  goal: { position: 'absolute', start: 0, end: 0, borderTopWidth: 2, borderStyle: 'dashed' },
  legendRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  legendSwatch: { width: 18, borderTopWidth: 2, borderStyle: 'dashed' },
  flex: { flexGrow: 1 },
  labels: { flexDirection: 'row' },
  label: { flex: 1, textAlign: 'center' },
});
