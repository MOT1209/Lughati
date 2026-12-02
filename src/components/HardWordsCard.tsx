import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { PronounceButton } from '@/components/PronounceButton';
import { Card, Text } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import type { HardWord } from '@/hooks/useProgressInsights';
import type { LanguageCode } from '@/types';
import { isolateTerm, meaningOf } from '@/utils/meaning';

interface HardWordsCardProps {
  words: HardWord[];
  source?: LanguageCode | null;
}

/** The words missed most in review, with their meaning, the counts and a listen button. */
export function HardWordsCard({ words, source }: HardWordsCardProps) {
  const { t } = useTranslation();
  const { colors, spacing } = useTheme();

  return (
    <Card style={{ gap: spacing.md }}>
      <View style={{ gap: spacing.xs }}>
        <Text variant="subheading" accessibilityRole="header">
          {t('progress.hardWordsTitle')}
        </Text>
        <Text variant="small" color="textSecondary">
          {t(words.length === 0 ? 'progress.hardWordsEmpty' : 'progress.hardWordsHint')}
        </Text>
      </View>
      {words.map(({ word, state }, index) => {
        const counts = t('progress.hardWordsCounts', { wrong: state.wrongCount, right: state.correctCount });
        return (
          <View
            key={word.id}
            style={[
              styles.row,
              { gap: spacing.md, paddingTop: index === 0 ? 0 : spacing.sm, borderTopWidth: index === 0 ? 0 : 1, borderTopColor: colors.border },
            ]}
          >
            <View style={[styles.flex, { gap: 2 }]} accessible accessibilityLabel={`${word.term}: ${meaningOf(word, source)}. ${counts}`}>
              <Text variant="bodyStrong">{isolateTerm(word)}</Text>
              <Text variant="small" color="textSecondary">
                {meaningOf(word, source)}
              </Text>
              <Text variant="caption" color="error">
                {counts}
              </Text>
            </View>
            <PronounceButton text={word.term} language={word.targetLanguage} />
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
