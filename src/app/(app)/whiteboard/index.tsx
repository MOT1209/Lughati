import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Card, EmptyState, ErrorState, Icon, LoadingState, Screen, Text } from '@/components/ui';
import { MIN_TOUCH_TARGET } from '@/constants/app';
import { createBoard, createBoardRepository } from '@/features/whiteboard/repository';
import { useAsyncData } from '@/hooks/useAsyncData';
import { useTheme } from '@/hooks/useTheme';
import { deviceStorage } from '@/services/storage';
import { useAuthStore } from '@/store/authStore';
import { showAlert } from '@/utils/dialog';

export default function WhiteboardList() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const router = useRouter();
  const userId = useAuthStore((s) => s.session?.user.id ?? '');
  const repo = useMemo(() => createBoardRepository(deviceStorage, userId), [userId]);
  const data = useAsyncData(() => repo.list(), [userId]);

  const open = (id: string) => router.push({ pathname: '/whiteboard/[id]', params: { id } });
  const create = async () => {
    const board = createBoard(null);
    await repo.save(board);
    open(board.id);
  };
  const remove = (id: string) =>
    showAlert(t('whiteboard.deleteTitle'), t('whiteboard.deleteBody'), [
      { text: t('whiteboard.cancel'), style: 'cancel' },
      {
        text: t('whiteboard.delete'),
        style: 'destructive',
        onPress: async () => {
          await repo.remove(id);
          data.reload();
        },
      },
    ]);

  return (
    <Screen edges={['bottom']}>
      <Button title={t('whiteboard.newBoard')} icon="add" variant="gold" onPress={create} />
      {data.status === 'loading' ? <LoadingState /> : null}
      {data.status === 'error' ? <ErrorState message={t('whiteboard.loadError')} onRetry={data.reload} /> : null}
      {data.status === 'success' && data.data.length === 0 ? <EmptyState title={t('whiteboard.emptyTitle')} message={t('whiteboard.emptyMessage')} /> : null}
      {data.status === 'success'
        ? data.data.map((b) => (
            <Card key={b.id}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                <Pressable accessibilityRole="button" onPress={() => open(b.id)} style={{ flex: 1, minHeight: MIN_TOUCH_TARGET, justifyContent: 'center' }}>
                  <Text variant="bodyStrong">{b.title || t('whiteboard.untitled')}</Text>
                  <Text variant="caption" color="textSecondary">
                    {t('whiteboard.strokes', { count: b.strokeCount })}
                  </Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={t('whiteboard.delete')} onPress={() => remove(b.id)} style={{ minWidth: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="trash-outline" />
                </Pressable>
              </View>
            </Card>
          ))
        : null}
    </Screen>
  );
}
