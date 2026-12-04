import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import Svg from 'react-native-svg';
import { useTranslation } from 'react-i18next';

import { AiError } from '@/components/ai/AiError';
import { Button, Card, Input, Screen, Text } from '@/components/ui';
import { BOARD_SIZE } from '@/features/whiteboard/boardLesson';
import { createBoard } from '@/features/whiteboard/repository';
import { useBoardLesson } from '@/features/whiteboard/useBoardLesson';
import { useBoardRepository } from '@/features/whiteboard/useBoardRepository';
import { StrokeShape } from '@/features/whiteboard/WhiteboardCanvas';
import { useAiContext } from '@/hooks/useAiContext';
import { useTheme } from '@/hooks/useTheme';
import { AI_LIMITS } from '@/services/ai';
import type { LanguageCode } from '@/types';
import { showAlert } from '@/utils/dialog';

const PAPER = '#FFFFFF';

/**
 * "Explain it on the board": the tutor answers with a few steps; each step's drawing appears while
 * the device reads its sentence aloud (system TTS), then the next step follows. The learner can
 * pause, step back and forth, and keep the result as an ordinary board to write on. The life cycle
 * (requests, playback, interruptions, saving) lives in useBoardLesson.
 */
export default function AiBoard() {
  const { t } = useTranslation();
  const { spacing, radius, colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ topic?: string }>();
  const { context, level } = useAiContext();
  const { repo } = useBoardRepository();
  const [question, setQuestion] = useState(() => (typeof params.topic === 'string' && params.topic.trim() ? t('ai.tutor.suggestTopic', { topic: params.topic.trim().slice(0, 80) }) : ''));
  const board = useBoardLesson(context ?? null, (context?.explanationLanguage ?? 'ar') as LanguageCode);
  const { lesson, step, last, mode, action } = board;

  const explain = () => void board.explain(question);
  const save = async () => {
    try {
      const id = await board.save(async (title, strokes) => (await repo.save({ ...createBoard(null, title), strokes })).id);
      if (id) router.push({ pathname: '/whiteboard/[id]', params: { id } });
    } catch {
      showAlert(t('ai.board.title'), t('whiteboard.saveError'));
    }
  };

  if (!context) return <Text style={{ padding: spacing.lg }}>{t('ai.noProfile')}</Text>;
  return (
    <Screen edges={['bottom']}>
      <Text variant="small" color="textSecondary">
        {t('ai.level', { level })} · {t('ai.board.hint')}
      </Text>
      <Input label={t('ai.board.input')} value={question} onChangeText={setQuestion} maxLength={AI_LIMITS.message} multiline />
      <Button title={action.loading ? t('ai.board.drawing') : t('ai.board.explain')} icon="easel-outline" variant={lesson ? 'secondary' : 'gold'} loading={action.loading} disabled={!question.trim()} onPress={explain} />
      {action.state.status === 'error' ? <AiError code={action.state.code} onRetry={explain} /> : null}

      {lesson ? (
        <View style={{ gap: spacing.md }}>
          {lesson.data.title ? <Text variant="title">{lesson.data.title}</Text> : null}
          <View
            testID="board-lesson-paper"
            accessible
            accessibilityLabel={lesson.data.steps.slice(0, step + 1).map((s) => s.say).join(' ')}
            style={{ width: '100%', aspectRatio: BOARD_SIZE.width / BOARD_SIZE.height, backgroundColor: PAPER, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, overflow: 'hidden' }}
          >
            <Svg width="100%" height="100%" viewBox={`0 0 ${BOARD_SIZE.width} ${BOARD_SIZE.height}`}>
              {board.visible.map((s) => (
                <StrokeShape key={s.id} stroke={s} />
              ))}
            </Svg>
          </View>
          <Card>
            <Text variant="caption" color="textSecondary">
              {t('ai.board.step', { n: step + 1, total: last + 1 })}
            </Text>
            <Text accessibilityLiveRegion="polite">{lesson.data.steps[step]!.say}</Text>
            {board.noVoice ? (
              <Text variant="small" color="textSecondary">
                {t('ai.board.noVoice')}
              </Text>
            ) : board.speechFailed ? (
              <Text variant="small" color="textSecondary">
                {t('ai.board.speechError')}
              </Text>
            ) : null}
          </Card>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <Button title={t('ai.board.previous')} variant="secondary" icon="chevron-back" iconDirectional disabled={step === 0} onPress={() => board.goTo(step - 1)} />
            {board.noVoice ? null : mode === 'playing' ? (
              <Button title={t('ai.board.pause')} variant="secondary" icon="pause" onPress={board.pause} />
            ) : (
              <Button title={mode === 'finished' ? t('ai.board.replay') : t('ai.board.play')} icon={mode === 'finished' ? 'refresh' : 'play'} iconDirectional={mode !== 'finished'} onPress={board.play} />
            )}
            <Button title={t('ai.board.next')} variant="secondary" icon="chevron-forward" iconDirectional disabled={step === last} onPress={() => board.goTo(step + 1)} />
          </View>
          <Button title={t('ai.board.save')} variant="secondary" icon="download-outline" loading={board.saving} disabled={action.loading} onPress={() => void save()} />
        </View>
      ) : null}
    </Screen>
  );
}
