import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { LessonQuiz } from '@/components/LessonQuiz';
import { ListeningPractice } from '@/components/ListeningPractice';
import { MIN_MATCH_WORDS, VocabularyMatchGame } from '@/components/VocabularyMatchGame';
import { PronounceButton } from '@/components/PronounceButton';
import { ScreenHero } from '@/components/ScreenHero';
import { Button, Card, EmptyState, ErrorState, Icon, LoadingState, Screen, Text } from '@/components/ui';
import { openLessonBoard } from '@/features/whiteboard/repository';
import { useBoardRepository } from '@/features/whiteboard/useBoardRepository';
import { useAsyncData } from '@/hooks/useAsyncData';
import { useSpeechSupport } from '@/hooks/useSpeechSupport';
import { useTheme } from '@/hooks/useTheme';
import { useUiLocale } from '@/hooks/useUiLocale';
import { loadAchievementStats } from '@/services/achievements';
import { getRepositories } from '@/services/repositories';
import { useAuthStore } from '@/store/authStore';
import { useLearningStore } from '@/store/learningStore';
import type { LanguageCode, LearningPlan, LessonResult } from '@/types';
import { newlyUnlocked, type AchievementStats, type AchievementStatus } from '@/utils/achievements';
import { withTimeout } from '@/utils/async';
import { localize } from '@/utils/localize';
import { isolateTerm, meaningOf } from '@/utils/meaning';
import { OPTIONS_PER_EXERCISE } from '@/utils/exercises';
import { isPassed, lessonXp, PASS_RATIO, studyMinutesOf } from '@/utils/progression';
import { showAlert } from '@/utils/dialog';

type Step = 'intro' | 'quiz' | 'practice' | 'listening' | 'summary';

/** How long the summary waits for achievement data before showing without it. */
const CELEBRATION_TIMEOUT_MS = 2000;

type CelebrationSnapshot = [AchievementStats, LearningPlan];

/** Achievement figures and today's plan, or null if they cannot be read within the time limit. */
function celebrationSnapshot(userId: string, language: LanguageCode): Promise<CelebrationSnapshot | null> {
  return withTimeout(
    Promise.all([loadAchievementStats(userId), getRepositories().plans.get(userId, language)]),
    CELEBRATION_TIMEOUT_MS,
  );
}

/** What this run changed beyond the score: shown on the summary, never required for saving. */
interface Celebration {
  goalReached: boolean;
  unlocked: AchievementStatus[];
}

export default function LessonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const { colors, spacing, radius } = useTheme();
  const { locale } = useUiLocale();
  const userId = useAuthStore((s) => s.session?.user.id ?? '');
  const notifyProgressChanged = useLearningStore((s) => s.notifyProgressChanged);
  const source = useLearningStore((s) => s.profile?.source ?? null);
  const [step, setStep] = useState<Step>('intro');
  const [result, setResult] = useState<LessonResult | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [quizRun, setQuizRun] = useState(0); // a new run remounts the quiz with a fresh session
  const saving = useRef(false); // a double tap on the last button must not record the lesson twice
  const quizStartedAt = useRef(0); // study time is what the run really took, not the lesson's estimate
  const [leaving, setLeaving] = useState(false);
  const [celebration, setCelebration] = useState<Celebration | null>(null);

  // A confirmed exit normally unmounts the screen. If it is still here shortly after (the removal
  // did not happen), turn the guard back on so a later exit asks again instead of dropping answers.
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(false), 1000);
    return () => clearTimeout(timer);
  }, [leaving]);

  // Leaving mid-quiz (header back, Android back, a swipe) would drop every answer given so far,
  // so ask first. Other steps have nothing unsaved and leave without a prompt.
  usePreventRemove(step === 'quiz' && !leaving, ({ repeat }) => {
    showAlert(t('lesson.leaveTitle'), t('lesson.leaveMessage'), [
      { text: t('lesson.stay'), style: 'cancel' },
      {
        text: t('lesson.leaveConfirm'),
        style: 'destructive',
        onPress: () => {
          setLeaving(true);
          repeat();
        },
      },
    ]);
  });

  const { repo: boards } = useBoardRepository();
  const data = useAsyncData(async () => {
    const repos = getRepositories();
    const [lesson, words, sentences, exercises] = await Promise.all([
      repos.lessons.getById(id),
      repos.lessons.getVocabulary(id),
      repos.lessons.getSentences(id),
      repos.lessons.getExercises(id),
    ]);
    return { lesson, words, sentences, exercises };
  }, [id]);
  // Listening practice needs a voice for the lesson's language (hidden when the device has none).
  const canListen = useSpeechSupport(data.status === 'success' ? (data.data.lesson?.targetLanguage ?? null) : null);
  const lessonLanguage = data.status === 'success' ? (data.data.lesson?.targetLanguage ?? null) : null;

  // When a run starts: its clock, and the "before" picture for the summary's celebration. Taking
  // that picture now (not when the run ends) means nothing is read between the last answer and
  // the save, so an interruption there cannot cost the result.
  const celebrationBefore = useRef<Promise<CelebrationSnapshot | null> | null>(null);
  const currentRun = useRef(0);
  useEffect(() => {
    if (step !== 'quiz') return;
    quizStartedAt.current = Date.now();
    currentRun.current = quizRun;
    celebrationBefore.current = lessonLanguage ? celebrationSnapshot(userId, lessonLanguage) : null;
  }, [step, quizRun, userId, lessonLanguage]);

  if (data.status === 'loading') {
    return (
      <Screen edges={['bottom']}>
        <LoadingState />
      </Screen>
    );
  }
  if (data.status === 'error') {
    return (
      <Screen edges={['bottom']}>
        <ErrorState error={data.error} onRetry={data.reload} />
      </Screen>
    );
  }

  const { lesson, words, sentences, exercises } = data.data;
  if (!lesson) {
    return (
      <Screen edges={['bottom']}>
        <EmptyState title={t('lesson.title')} message={t('lesson.notFound')} actionLabel={t('lesson.backToLessons')} onAction={() => router.back()} />
      </Screen>
    );
  }

  const finish = async (final: LessonResult) => {
    if (saving.current) return;
    saving.current = true;
    setSaveFailed(false);
    setResult(final);
    setCelebration(null);
    // Study time is the quiz itself, measured before anything else happens.
    const minutes = studyMinutesOf(Date.now() - quizStartedAt.current);
    const run = currentRun.current;
    const before = celebrationBefore.current;
    try {
      // The result is saved first, with nothing awaited before it.
      await getRepositories().progress.completeLesson(userId, lesson.id, final, { minutes });
      notifyProgressChanged();
      setStep('summary');
    } catch {
      setSaveFailed(true);
      return;
    } finally {
      saving.current = false;
    }
    // Then, best effort and after the summary is already shown: what this run unlocked.
    const [statsBefore, planBefore] = (await before) ?? [];
    if (!statsBefore || !planBefore) return;
    const after = await celebrationSnapshot(userId, lesson.targetLanguage);
    if (!after || currentRun.current !== run) return; // a newer run started meanwhile
    const [statsAfter, planAfter] = after;
    setCelebration({
      goalReached: planBefore.minutesToday < planBefore.dailyGoalMinutes && planAfter.minutesToday >= planAfter.dailyGoalMinutes,
      unlocked: newlyUnlocked(statsBefore, statsAfter),
    });
  };

  // Practice records an attempt (not a completion): the lesson's progression stays untouched.
  const persistPractice = async (practice: LessonResult) => {
    await getRepositories().progress.recordAttempt(userId, lesson.id, practice, { completed: false, kind: 'practice' });
    notifyProgressChanged();
  };

  if (step === 'practice') {
    return (
      <Screen edges={['bottom']}>
        <VocabularyMatchGame
          words={words}
          source={source}
          onFinish={persistPractice}
          onExit={() => setStep('intro')}
        />
      </Screen>
    );
  }

  if (step === 'listening') {
    return (
      <Screen edges={['bottom']}>
        <ListeningPractice
          lessonId={lesson.id}
          words={words}
          source={source}
          onFinish={persistPractice}
          onExit={() => setStep('intro')}
        />
      </Screen>
    );
  }

  if (step === 'quiz') {
    return (
      <Screen edges={['bottom']}>
        <LessonQuiz key={quizRun} exercises={exercises} words={words} sentences={sentences} source={source} onFinish={finish} />
        {saveFailed && result ? (
          <View style={{ gap: spacing.sm }} accessibilityLiveRegion="polite">
            <Text color="error">{t('lesson.saveFailed')}</Text>
            <Button title={t('common.retry')} onPress={() => finish(result)} />
          </View>
        ) : null}
      </Screen>
    );
  }

  if (step === 'summary' && result) {
    const passed = isPassed(result);
    const retryLesson = () => {
      setResult(null);
      setQuizRun((run) => run + 1);
      setStep('quiz');
    };
    return (
      <Screen edges={['bottom']} contentStyle={{ justifyContent: 'center' }}>
        <LinearGradient
          colors={[colors.heroStart, colors.heroMid, colors.heroEnd]}
          locations={[0, 0.5, 1]}
          start={{ x: 1, y: 0 }}
          end={{ x: 0.2, y: 1 }}
          style={{ borderRadius: radius.xl, padding: spacing.xl, gap: spacing.sm, alignItems: 'center' }}
        >
          <Text variant="title" color="onHero" accessibilityRole="header" style={{ textAlign: 'center' }}>
            {t(passed ? 'lesson.summaryTitle' : 'lesson.notPassedTitle')}
          </Text>
          <Text variant="display" color="heroGold">
            {t('lesson.summaryScore', { correct: result.correct, total: result.total })}
          </Text>
          {passed ? null : (
            <Text color="onHeroMuted" style={{ textAlign: 'center' }}>
              {t('lesson.notPassedMessage', { percent: Math.round(PASS_RATIO * 100) })}
            </Text>
          )}
          <Text color="onHeroMuted">{t('lesson.summaryXp', { xp: lessonXp(result) })}</Text>
          {celebration && (celebration.goalReached || celebration.unlocked.length > 0) ? (
            <View style={{ gap: spacing.xs, marginTop: spacing.sm, alignItems: 'center' }} accessibilityLiveRegion="polite">
              {celebration.goalReached ? (
                <View style={[styles.word, { gap: spacing.xs }]}>
                  <Icon name="checkmark-circle" color="heroGold" />
                  <Text variant="bodyStrong" color="heroGold">
                    {t('lesson.goalReached')}
                  </Text>
                </View>
              ) : null}
              {celebration.unlocked.map((achievement) => (
                <View key={achievement.id} style={[styles.word, { gap: spacing.xs }]}>
                  <Icon name={achievement.icon} color="heroGold" />
                  <Text variant="bodyStrong" color="onHero">
                    {t('lesson.newAchievement', {
                      title: t(`achievements.items.${achievement.id}.title` as 'achievements.items.first-lesson.title'),
                    })}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </LinearGradient>
        {passed ? null : <Button title={t('lesson.retryLesson')} variant="gold" icon="refresh-outline" onPress={retryLesson} />}
        <Button
          title={t('lesson.backToLessons')}
          variant={passed ? 'gold' : 'secondary'}
          icon="arrow-back-outline"
          iconDirectional
          onPress={() => router.back()}
        />
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']} contentStyle={{ padding: 0, gap: 0 }}>
      <ScreenHero
        topInset={false}
        eyebrow={t('home.lessonMeta', { level: lesson.levelId, count: lesson.estimatedMinutes })}
        title={localize(lesson.title, locale)}
      >
        <Text color="onHeroMuted">{localize(lesson.summary, locale)}</Text>
      </ScreenHero>

      <View style={{ padding: spacing.lg, gap: spacing.md }}>
        <Card style={{ gap: spacing.md }}>
          <Text variant="subheading">{t('lesson.vocabulary')}</Text>
          {words.map((word, i) => (
            <View
              key={word.id}
              style={[
                styles.word,
                { gap: spacing.md, paddingTop: i === 0 ? 0 : spacing.sm, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.border },
              ]}
            >
              {/* Word and meaning are read as one item; the listen button stays its own control. */}
              <View
                style={[styles.word, styles.flex, { gap: spacing.md }]}
                accessible
                accessibilityLabel={`${word.term}: ${meaningOf(word, source)}`}
              >
                <Text variant="bodyStrong" style={styles.flex}>
                  {isolateTerm(word)}
                </Text>
                <Text variant="small" color="textSecondary" style={styles.flex}>
                  {meaningOf(word, source)}
                </Text>
              </View>
              <PronounceButton text={word.term} language={word.targetLanguage} />
            </View>
          ))}
        </Card>

        {exercises.length === 0 ? (
          <Text color="textSecondary">{t('lesson.noExercises')}</Text>
        ) : (
          <Button title={t('lesson.start')} variant="gold" icon="play-outline" iconDirectional onPress={() => setStep('quiz')} />
        )}

        {words.length >= MIN_MATCH_WORDS ? (
          <Button
            title={t('practice.play')}
            variant="secondary"
            icon="game-controller-outline"
            onPress={() => setStep('practice')}
          />
        ) : null}

        {canListen && words.length >= OPTIONS_PER_EXERCISE ? (
          <Button title={t('listening.play')} variant="secondary" icon="headset-outline" onPress={() => setStep('listening')} />
        ) : null}

        <Button
          title={t('lesson.askTutor')}
          variant="secondary"
          icon="chatbubbles-outline"
          onPress={() => router.push({ pathname: '/ai/tutor', params: { topic: localize(lesson.title, locale) } })}
        />

        <Button
          title={t('whiteboard.openForLesson')}
          variant="secondary"
          icon="brush-outline"
          onPress={async () => {
            const boardId = await openLessonBoard(boards, lesson.id, localize(lesson.title, locale));
            router.push({ pathname: '/whiteboard/[id]', params: { id: boardId } });
          }}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  word: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  flex: { flex: 1 },
});
