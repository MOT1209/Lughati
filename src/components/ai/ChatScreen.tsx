import { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Input, Screen, Text } from '@/components/ui';
import { isolate } from '@/utils/bidi';
import { useTheme } from '@/hooks/useTheme';
import type { AIErrorCode } from '@/services/ai';

import { AiError } from './AiError';

/** Shared shell of the two conversation features: header slot, thread slot, input + send + retry. */
export function ChatScreen(props: {
  header?: React.ReactNode;
  thread: React.ReactNode;
  inputLabel: string;
  loading: boolean;
  error: AIErrorCode | null;
  onRetry: () => void;
  onSend: (text: string) => Promise<boolean>;
  footer?: React.ReactNode;
  /** Ready-made questions shown before the first message; a tap sends one. */
  suggestions?: { title: string; items: string[] };
  /** Put the text back in the box when sending fails (off when the screen shows the failed message itself). */
  restoreOnFailure?: boolean;
  /** Scroll to the newest message as the thread grows (only once there is a thread, so the top stays visible on open). */
  stickToEnd?: boolean;
}) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const [text, setText] = useState('');
  const send = async () => {
    const value = text.trim();
    if (!value || props.loading) return;
    setText('');
    const sent = await props.onSend(value);
    if (!sent && props.restoreOnFailure !== false) setText(value);
  };
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} stickToEnd={props.stickToEnd}>
        {props.header}
        <View style={{ gap: spacing.sm }}>{props.thread}</View>
        {props.suggestions && props.suggestions.items.length > 0 ? (
          <View style={{ gap: spacing.sm }}>
            <Text variant="small" color="textSecondary">
              {props.suggestions.title}
            </Text>
            {props.suggestions.items.map((item) => (
              <Button key={item} title={isolate(item)} variant="secondary" icon="chatbubble-ellipses-outline" disabled={props.loading} onPress={() => void props.onSend(item)} />
            ))}
          </View>
        ) : null}
        {props.error ? <AiError code={props.error} onRetry={props.onRetry} /> : null}
        <View style={{ gap: spacing.md }}>
          <Input label={props.inputLabel} value={text} onChangeText={setText} multiline maxLength={800} textAlignVertical="top" />
          <Button title={t('ai.common.send')} icon="send-outline" onPress={send} loading={props.loading} disabled={text.trim().length === 0} />
          {props.footer}
          <Text variant="caption" color="textSecondary">
            {t('ai.disclaimer')}
          </Text>
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}
