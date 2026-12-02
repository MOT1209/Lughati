import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { OptionButton, type OptionState } from '@/components/OptionButton';
import { PronounceButton } from '@/components/PronounceButton';
import { ProgressBar } from '@/components/ProgressBar';
import { Button, Card, Input, Text } from '@/components/ui';
import { MIN_TOUCH_TARGET } from '@/constants/app';
import { useTheme } from '@/hooks/useTheme';
import type { Exercise, LanguageCode, LessonResult, Sentence, Vocabulary } from '@/types';
import { checkWrittenAnswer, type AnswerVerdict } from '@/utils/answerCheck';
import { isolate, isolateLtr } from '@/utils/bidi';
import { joinTokens, sentenceTokens } from '@/utils/exercises';
import { answer, answerWith, initialSession, isFinished, next } from '@/utils/lessonSession';
import { isolateTerm, meaningLanguage, meaningOf } from '@/utils/meaning';
import { showAlert } from '@/utils/dialog';

interface LessonQuizProps {
  exercises: Exercise[];
  words: Vocabulary[];
  /** The lesson's sentences; needed by its 'order' exercises. */
  sentences?: Sentence[];
  /** The learner's own language; meanings are shown in it. */
  source?: LanguageCode | null;
  onFinish: (result: LessonResult) => void;
}

const isolateIn = (language: LanguageCode, text: string) => (language === 'ar' ? isolate(text) : isolateLtr(text));

/** A sentence's meaning in the learner's language (same fallback rule as words). */
function sentenceMeaning(sentence: Sentence, source?: LanguageCode | null): string {
  return (
    sentence.translations[meaningLanguage(sentence.targetLanguage, source)] ??
    sentence.translations[meaningLanguage(sentence.targetLanguage)] ??
    ''
  );
}

/** The verdict of an answered exercise, from the stored response. */
function verdictOf(exercise: Exercise, response: string, words: Map<string, Vocabulary>, sentences: Map<string, Sentence>): AnswerVerdict {
  if (exercise.type === 'write') {
    const word = words.get(exercise.subjectId);
    return word ? checkWrittenAnswer(response, word.term, word.targetLanguage) : 'wrong';
  }
  if (exercise.type === 'order') {
    const sentence = sentences.get(exercise.subjectId);
    return sentence && response === joinTokens(sentenceTokens(sentence.text)) ? 'correct' : 'wrong';
  }
  return response === exercise.answer ? 'correct' : 'wrong';
}

export function LessonQuiz({ exercises, words, sentences = [], source, onFinish }: LessonQuizProps) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const [session, setSession] = useState(initialSession);
  const byId = new Map(words.map((word) => [word.id, word]));
  const sentenceById = new Map(sentences.map((sentence) => [sentence.id, sentence]));

  const exercise = exercises[session.index];
  if (!exercise || isFinished(session, exercises.length)) return null;

  // 'multiple-choice' shows the target word and asks for its meaning; the other types show a meaning.
  const askMeaning = exercise.type === 'multiple-choice';
  const label = (id: string) => {
    const word = byId.get(id);
    if (!word) return '';
    return askMeaning ? meaningOf(word, source) : isolateTerm(word);
  };
  const subject = byId.get(exercise.subjectId);
  const sentence = exercise.type === 'order' ? sentenceById.get(exercise.subjectId) : undefined;
  const prompt = sentence
    ? sentenceMeaning(sentence, source)
    : subject
      ? askMeaning
        ? isolateTerm(subject)
        : meaningOf(subject, source)
      : '';
  const question =
    exercise.type === 'multiple-choice'
      ? 'lesson.questionMeaning'
      : exercise.type === 'write'
        ? 'lesson.questionWrite'
        : exercise.type === 'order'
          ? 'lesson.questionOrder'
          : 'lesson.questionWord';

  const answered = session.selected !== null;
  const verdict = answered ? verdictOf(exercise, session.selected!, byId, sentenceById) : null;
  const isLast = session.index === exercises.length - 1;
  // What the learner should see as the right answer, in its own direction.
  const rightAnswer = sentence
    ? isolateIn(sentence.targetLanguage, sentence.text)
    : exercise.type === 'write' && subject
      ? isolateTerm(subject)
      : label(exercise.answer);

  const stateOf = (id: string): OptionState => {
    if (!answered) return 'idle';
    if (id === exercise.answer) return 'correct';
    return id === session.selected ? 'wrong' : 'dimmed';
  };

  const onNext = () => {
    if (isLast) {
      // Confirm before finishing the lesson; showAlert maps to the browser's confirm on web.
      showAlert(
        t('lesson.finishTitle'),
        t('lesson.finishConfirmation'),
        [
          { text: t('lesson.cancel'), style: 'cancel' },
          { text: t('lesson.finish'), onPress: () => onFinish({ correct: session.correct, total: exercises.length }) },
        ],
        { cancelable: false },
      );
    } else {
      setSession(next(session));
    }
  };

  const submit = (response: string) => {
    setSession(answerWith(session, response, verdictOf(exercise, response, byId, sentenceById) !== 'wrong'));
  };

  return (
    <View style={{ gap: spacing.lg }}>
      <View style={{ gap: spacing.xs }}>
        <ProgressBar value={session.index / exercises.length} accessibilityLabel={t('lesson.questionOf', { current: session.index + 1, total: exercises.length })} />
        <Text variant="caption" color="textSecondary">
          {t('lesson.questionOf', { current: session.index + 1, total: exercises.length })}
        </Text>
      </View>

      <Card style={{ gap: spacing.sm, alignItems: 'center', padding: spacing.xl }}>
        <Text variant="small" color="textSecondary" style={{ textAlign: 'center' }}>
          {t(question)}
        </Text>
        <Text variant={sentence ? 'heading' : 'display'} accessibilityRole="header" style={{ textAlign: 'center' }}>
          {prompt}
        </Text>
        {/* Only the word being asked about is spoken: reading a translate option would give it away. */}
        {askMeaning && subject ? <PronounceButton key={subject.id} text={subject.term} language={subject.targetLanguage} /> : null}
      </Card>

      {exercise.type === 'write' && subject ? (
        <WriteAnswer key={exercise.id} answered={answered} onSubmit={submit} />
      ) : exercise.type === 'order' && sentence ? (
        <OrderAnswer key={exercise.id} tiles={exercise.tiles ?? []} language={sentence.targetLanguage} answered={answered} verdict={verdict} onSubmit={submit} />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {exercise.options.map((id) => (
            <OptionButton
              key={id}
              text={label(id)}
              accessibilityLabel={t('lesson.option', { text: label(id) })}
              state={stateOf(id)}
              disabled={answered}
              onPress={() => setSession(answer(session, exercise, id))}
            />
          ))}
        </View>
      )}

      {answered ? (
        <View style={{ gap: spacing.sm }} accessibilityLiveRegion="polite">
          <Text variant="bodyStrong" color={verdict === 'wrong' ? 'error' : 'success'}>
            {t(verdict === 'almost' ? 'lesson.almost' : verdict === 'wrong' ? 'lesson.incorrect' : 'lesson.correct')}
          </Text>
          {verdict === 'wrong' ? <Text color="textSecondary">{t('lesson.correctAnswerWas', { answer: rightAnswer })}</Text> : null}
          {verdict === 'almost' ? <Text color="textSecondary">{t('lesson.exactSpelling', { answer: rightAnswer })}</Text> : null}
          {/* After answering, the learner can hear what they just wrote or built. */}
          {exercise.type === 'write' && subject ? <PronounceButton text={subject.term} language={subject.targetLanguage} /> : null}
          {sentence ? <PronounceButton text={sentence.text} language={sentence.targetLanguage} /> : null}
          <Button title={t(isLast ? 'lesson.finish' : 'lesson.next')} variant="gold" onPress={onNext} />
        </View>
      ) : null}
    </View>
  );
}

interface AnswerInputProps {
  answered: boolean;
  verdict: AnswerVerdict | null;
  onSubmit: (response: string) => void;
}

/** "Type the word": a text field and a Check button (the keyboard's submit key checks too). */
function WriteAnswer({ answered, onSubmit }: Omit<AnswerInputProps, 'verdict'>) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const [text, setText] = useState('');
  const canCheck = !answered && text.trim() !== '';

  return (
    <View style={{ gap: spacing.sm }}>
      <Input
        label={t('lesson.yourAnswer')}
        value={text}
        onChangeText={setText}
        editable={!answered}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        returnKeyType="done"
        onSubmitEditing={() => (canCheck ? onSubmit(text) : undefined)}
      />
      {answered ? null : <Button title={t('lesson.check')} disabled={!canCheck} onPress={() => onSubmit(text)} />}
    </View>
  );
}

interface OrderAnswerProps extends AnswerInputProps {
  tiles: string[];
  /** The sentence's language: tiles are laid out in its direction, whatever the UI direction. */
  language: LanguageCode;
}

/**
 * "Put the words in order": tap a tile to move it into the sentence, tap it there to send it back.
 * Tiles are tracked by position, so a word that appears twice is two separate tiles.
 */
function OrderAnswer({ tiles, language, answered, verdict, onSubmit }: OrderAnswerProps) {
  const { t } = useTranslation();
  const { colors, spacing, radius } = useTheme();
  const [placed, setPlaced] = useState<number[]>([]);
  const direction = language === 'ar' ? 'rtl' : 'ltr';
  const built = joinTokens(placed.map((index) => tiles[index]!));
  const complete = placed.length === tiles.length && tiles.length > 0;

  const tile = (index: number, inSentence: boolean) => {
    const text = tiles[index]!;
    return (
      <Pressable
        key={index}
        disabled={answered}
        onPress={() => setPlaced((current) => (inSentence ? current.filter((i) => i !== index) : [...current, index]))}
        accessibilityRole="button"
        accessibilityLabel={t(inSentence ? 'lesson.tileRemove' : 'lesson.tileAdd', { text: isolateIn(language, text) })}
        accessibilityState={{ disabled: answered }}
        style={[
          styles.tile,
          {
            paddingHorizontal: spacing.md,
            borderRadius: radius.md,
            borderColor: colors.borderStrong,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <Text variant="bodyStrong">{text}</Text>
      </Pressable>
    );
  };

  const pool = tiles.map((_, index) => index).filter((index) => !placed.includes(index));
  const sentenceBorder = verdict === 'wrong' ? colors.error : verdict ? colors.success : colors.borderStrong;

  return (
    <View style={{ gap: spacing.md }}>
      <View
        accessibilityLabel={t('lesson.builtSentence')}
        style={[
          styles.row,
          styles.sentence,
          { direction, gap: spacing.sm, padding: spacing.sm, borderRadius: radius.lg, borderColor: sentenceBorder },
        ]}
      >
        {placed.length === 0 ? (
          <Text color="textSecondary" style={{ alignSelf: 'center' }}>
            {t('lesson.sentenceEmpty')}
          </Text>
        ) : (
          placed.map((index) => tile(index, true))
        )}
      </View>
      <View style={[styles.row, { direction, gap: spacing.sm }]}>{pool.map((index) => tile(index, false))}</View>
      {answered ? null : <Button title={t('lesson.check')} disabled={!complete} onPress={() => onSubmit(built)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap' },
  sentence: { minHeight: MIN_TOUCH_TARGET + 16, borderWidth: 1, borderStyle: 'dashed' },
  tile: { minHeight: MIN_TOUCH_TARGET, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
