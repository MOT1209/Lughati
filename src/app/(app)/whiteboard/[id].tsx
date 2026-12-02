import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, ErrorState, Input, LoadingState, Screen, Text } from '@/components/ui';
import { boardBounds, fitView, IDENTITY_VIEW, isVisible, zoomAt, type View as BoardView } from '@/features/whiteboard/geometry';
import { INK_COLORS, LIMITS, PEN_WIDTHS, type Board, type Point, type Stroke, type Tool } from '@/features/whiteboard/model';
import { boardReducer, initialBoardState } from '@/features/whiteboard/reducer';
import { type BoardRepository } from '@/features/whiteboard/repository';
import { useBoardRepository } from '@/features/whiteboard/useBoardRepository';
import { Toolbar } from '@/features/whiteboard/Toolbar';
import { nextStrokeId, WhiteboardCanvas } from '@/features/whiteboard/WhiteboardCanvas';
import { useAsyncData } from '@/hooks/useAsyncData';
import { useTheme } from '@/hooks/useTheme';
import { getRepositories } from '@/services/repositories';
import { showAlert } from '@/utils/dialog';

const SAVE_DELAY_MS = 600;

export default function WhiteboardScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { repo, userId } = useBoardRepository();
  const data = useAsyncData(() => repo.get(String(id)), [userId, String(id)]);

  if (data.status === 'loading') return <LoadingState />;
  if (data.status === 'error' || !data.data) return <ErrorState message={t('whiteboard.loadError')} onRetry={data.reload} />;
  return <Editor board={data.data} repo={repo} />;
}

function Editor({ board, repo }: { board: Board; repo: BoardRepository }) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const [state, dispatch] = useReducer(boardReducer, board.strokes, initialBoardState);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState<string>(INK_COLORS[0]);
  const [width, setWidth] = useState<number>(PEN_WIDTHS[1]);
  const [table, setTable] = useState({ rows: 3, cols: 3 });
  // Text tool: where the paper was tapped, while the words are being typed.
  const [textAt, setTextAt] = useState<Point | null>(null);
  const [draftText, setDraftText] = useState('');
  const [saved, setSaved] = useState(board.strokes); // the strokes last written (same identity as state when in sync)
  const [failed, setFailed] = useState(false);
  const latest = useRef({ strokes: state.strokes, saved: board.strokes });
  const [view, setView] = useState<BoardView>(IDENTITY_VIEW);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const fitted = useRef(false);

  // On open (once the paper has a size): if the drawing does not fit, zoom out so all of it shows.
  useEffect(() => {
    if (fitted.current || size.width === 0) return;
    fitted.current = true;
    setView(fitView(boardBounds(state.strokes), size));
  }, [size, state.strokes]);

  const save = useCallback(
    async (strokes: Stroke[]) => {
      try {
        await repo.save({ ...board, strokes });
        latest.current.saved = strokes;
        setSaved(strokes);
        setFailed(false);
      } catch {
        setFailed(true);
      }
    },
    [repo, board],
  );

  // Debounced autosave on every change; flushed when the screen goes away.
  useEffect(() => {
    latest.current.strokes = state.strokes;
    if (state.strokes === saved) return;
    const timer = setTimeout(() => void save(state.strokes), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [state.strokes, saved, save]);
  useEffect(
    () => () => {
      if (latest.current.strokes !== latest.current.saved) void save(latest.current.strokes);
    },
    [save],
  );
  const status = failed ? 'error' : state.strokes === saved ? 'saved' : 'saving';

  const onTool = (next: Tool) => {
    setTool(next);
    setSelectedId(null);
    if (next !== 'text') setTextAt(null);
  };
  const centre = { x: size.width / 2, y: size.height / 2 };
  const showAll = (strokes: Stroke[]) => setView(fitView(boardBounds(strokes), size));
  const deleteSelected = () => {
    if (!selectedId) return;
    dispatch({ type: 'erase', ids: [selectedId] });
    setSelectedId(null);
  };
  // Lesson boards: the lesson's words, one per line under what is already drawn, to copy beside them.
  const addLessonWords = async () => {
    if (!board.lessonId) return;
    try {
      const words = await getRepositories().lessons.getVocabulary(board.lessonId);
      if (words.length === 0) return;
      const bounds = boardBounds(state.strokes);
      const top = bounds ? bounds.y + bounds.height + 24 : 24;
      const added: Stroke[] = words.map((word, i) => ({
        id: nextStrokeId(),
        kind: 'text',
        color: INK_COLORS[1],
        width: PEN_WIDTHS[1],
        points: [{ x: 24, y: top + i * 44 }],
        text: word.term.slice(0, LIMITS.textLength),
      }));
      dispatch({ type: 'addMany', strokes: added });
      const all = [...state.strokes, ...added];
      const box = boardBounds(all);
      if (box && !isVisible(view, box, size)) showAll(all);
    } catch {
      showAlert(t('whiteboard.lessonWords'), t('whiteboard.lessonWordsError'));
    }
  };
  const addText = () => {
    const text = draftText.trim();
    if (!textAt || !text) return;
    dispatch({ type: 'add', stroke: { id: nextStrokeId(), kind: 'text', color, width, points: [textAt], text } });
    setTextAt(null);
    setDraftText('');
  };
  const onClear = () =>
    showAlert(t('whiteboard.clearTitle'), t('whiteboard.clearBody'), [
      { text: t('whiteboard.cancel'), style: 'cancel' },
      { text: t('whiteboard.clear'), style: 'destructive', onPress: () => dispatch({ type: 'clear' }) },
    ]);

  return (
    <Screen scroll={false} edges={['bottom']}>
      <Toolbar
        tool={tool}
        color={color}
        width={width}
        canUndo={state.past.length > 0}
        canRedo={state.future.length > 0}
        onTool={onTool}
        table={table}
        onTable={setTable}
        onColor={setColor}
        onWidth={setWidth}
        onUndo={() => dispatch({ type: 'undo' })}
        onRedo={() => dispatch({ type: 'redo' })}
        onClear={onClear}
        onZoomIn={() => setView((v) => zoomAt(v, 1.25, centre))}
        onZoomOut={() => setView((v) => zoomAt(v, 0.8, centre))}
        onFit={() => showAll(state.strokes)}
        onLessonWords={board.lessonId ? () => void addLessonWords() : undefined}
        selected={selectedId !== null && state.strokes.some((s) => s.id === selectedId)}
        onDeleteSelected={deleteSelected}
        hint={tool === 'text' && !textAt ? t('whiteboard.tapToWrite') : tool === 'select' ? t('whiteboard.selectHint') : undefined}
      />
      {textAt ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'flex-end' }}>
          <View style={{ flexGrow: 1, flexBasis: 200 }}>
            <Input
              label={t('whiteboard.textLabel')}
              value={draftText}
              onChangeText={setDraftText}
              placeholder={t('whiteboard.textPlaceholder')}
              maxLength={LIMITS.textLength}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={addText}
            />
          </View>
          <Button title={t('whiteboard.addText')} onPress={addText} disabled={!draftText.trim()} />
          <Button title={t('whiteboard.cancel')} variant="secondary" onPress={() => setTextAt(null)} />
        </View>
      ) : null}
      <WhiteboardCanvas
        strokes={state.strokes}
        tool={tool}
        color={color}
        width={width}
        view={view}
        onView={setView}
        onSize={setSize}
        onAdd={(stroke) => dispatch({ type: 'add', stroke })}
        onReplace={(strokes) => dispatch({ type: 'replace', strokes })}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onMove={(id, dx, dy) => dispatch({ type: 'move', id, dx, dy })}
        onTextRequest={(at) => {
          setTextAt(at);
          setDraftText('');
        }}
        table={table}
        accessibilityLabel={t('whiteboard.canvasLabel')}
      />
      <View style={{ minHeight: spacing.xl }}>
        <Text variant="caption" color={status === 'error' ? 'error' : 'textSecondary'} accessibilityLiveRegion="polite">
          {status === 'error' ? t('whiteboard.saveError') : status === 'saving' ? t('whiteboard.saving') : t('whiteboard.saved')}
        </Text>
      </View>
    </Screen>
  );
}
