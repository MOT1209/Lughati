import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import Svg from 'react-native-svg';
import { useTranslation } from 'react-i18next';

import { AiError } from '@/components/ai/AiError';
import { Button, Card, Input, Screen, Text } from '@/components/ui';
import { BOARD_SIZE, lessonStrokes, type BoardLesson } from '@/features/whiteboard/boardLesson';
import { LIMITS, type Stroke } from '@/features/whiteboard/model';
import { createBoard } from '@/features/whiteboard/repository';
import { useBoardRepository } from '@/features/whiteboard/useBoardRepository';
import { nextStrokeId, StrokeShape } from '@/features/whiteboard/WhiteboardCanvas';
import { useAiAction } from '@/hooks/useAiAction';
import { useAiContext } from '@/hooks/useAiContext';
import { useTheme } from '@/hooks/useTheme';
import { AI_LIMITS, explainOnBoard } from '@/services/ai';
import { getSpeechService } from '@/services/speech';
import type { LanguageCode } from '@/types';
import { showAlert } from '@/utils/dialog';

const PAPER = '#FFFFFF';

/**
 * "Explain it on the board": the tutor answers with a few steps; each step's drawing appears while
 * the device reads its sentence aloud (system TTS), then the next step follows. The learner can
 * pause, step back and forth, and keep the result as an ordinary board to write on.
 */
export default function AiBoard() {
  const { t } = useTranslation();
  const { spacing, radius, colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ topic?: string }>();
  const { context, level } = useAiContext();
  const { repo } = useBoardRepository();
  const [question, setQuestion] = useState(() => (typeof params.topic === 'string' && params.topic.trim() ? t('ai.tutor.suggestTopic', { topic: params.topic.trim().slice(0, 80) }) : ''));
  const [lesson, setLesson] = useState<{ data: BoardLesson; strokes: Stroke[][] } | null>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  // Each spoken sentence gets a number; an "ended" callback of an older one (stopped, replaced) is ignored.
  const utterance = useRef(0);
  const action = useAiAction(async (q: string) => {
    if (!context) throw new Error('no profile');
    return explainOnBoard(context, q);
  });

  const explain = async () => {
    const q = question.trim();
    if (!q || action.loading) return;
    const data = await action.run(q);
    if (!data) return;
    setLesson({ data, strokes: lessonStrokes(data, nextStrokeId) });
    setStep(0);
    setPlaying(true);
  };

  const last = lesson ? lesson.data.steps.length - 1 : 0;
  const language = (context?.explanationLanguage ?? 'ar') as LanguageCode;
  // While playing: read the current step, then move on; the last step ends the playback.
  useEffect(() => {
    if (!lesson || !playing) return;
    const mine = ++utterance.current;
    getSpeechService().speak(lesson.data.steps[step]!.say, language, {
      onEnd: () => {
        if (utterance.current !== mine) return;
        if (step < last) setStep(step + 1);
        else setPlaying(false);
      },
    });
    return () => {
      utterance.current += 1;
      getSpeechService().stop();
    };
  }, [lesson, step, playing, last, language]);
  useEffect(() => () => getSpeechService().stop(), []);

  const visible = useMemo(() => (lesson ? lesson.strokes.slice(0, step + 1).flat() : []), [lesson, step]);

  const go = (next: number) => {
    setPlaying(false);
    setStep(Math.max(0, Math.min(last, next)));
  };
  const save = async () => {
    if (!lesson || saving) return;
    setSaving(true);
    try {
      const title = (lesson.data.title || question.trim()).slice(0, LIMITS.titleLength);
      const saved = await repo.save({ ...createBoard(null, title), strokes: lesson.strokes.flat() });
      setPlaying(false);
      router.push({ pathname: '/whiteboard/[id]', params: { id: saved.id } });
    } catch {
      showAlert(t('ai.board.title'), t('whiteboard.saveError'));
    } finally {
      setSaving(false);
    }
  };

  if (!context) return <Text style={{ padding: spacing.lg }}>{t('ai.noProfile')}</Text>;
  return (
    <Screen edges={['bottom']}>
      <Text variant="small" color="textSecondary">
        {t('ai.level', { level })} · {t('ai.board.hint')}
      </Text>
      <Input label={t('ai.board.input')} value={question} onChangeText={setQuestion} maxLength={AI_LIMITS.message} multiline />
      <Button title={action.loading ? t('ai.board.drawing') : t('ai.board.explain')} icon="easel-outline" variant={lesson ? 'secondary' : 'gold'} loading={action.loading} disabled={!question.trim()} onPress={() => void explain()} />
      {action.state.status === 'error' ? <AiError code={action.state.code} onRetry={() => void explain()} /> : null}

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
              {visible.map((s) => (
                <StrokeShape key={s.id} stroke={s} />
              ))}
            </Svg>
          </View>
          <Card>
            <Text variant="caption" color="textSecondary">
              {t('ai.board.step', { n: step + 1, total: last + 1 })}
            </Text>
            <Text accessibilityLiveRegion="polite">{lesson.data.steps[step]!.say}</Text>
          </Card>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            <Button title={t('ai.board.previous')} variant="secondary" icon="chevron-back" iconDirectional disabled={step === 0} onPress={() => go(step - 1)} />
            {playing ? (
              <Button title={t('ai.board.pause')} variant="secondary" icon="pause" onPress={() => setPlaying(false)} />
            ) : (
              <Button
                title={step === last ? t('ai.board.replay') : t('ai.board.play')}
                icon={step === last ? 'refresh' : 'play'}
                iconDirectional={step !== last}
                onPress={() => {
                  if (step === last) setStep(0);
                  setPlaying(true);
                }}
              />
            )}
            <Button title={t('ai.board.next')} variant="secondary" icon="chevron-forward" iconDirectional disabled={step === last} onPress={() => go(step + 1)} />
          </View>
          <Button title={t('ai.board.save')} variant="secondary" icon="download-outline" loading={saving} onPress={() => void save()} />
        </View>
      ) : null}
    </Screen>
  );
}
