import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";

import {
  Button,
  ErrorState,
  Input,
  LoadingState,
  Screen,
  Text,
} from "@/components/ui";
import {
  INK_COLORS,
  LIMITS,
  PEN_WIDTHS,
  type Board,
  type Point,
  type Stroke,
  type Tool,
} from "@/features/whiteboard/model";
import { boardReducer, initialBoardState } from "@/features/whiteboard/reducer";
import { type BoardRepository } from "@/features/whiteboard/repository";
import { useBoardRepository } from "@/features/whiteboard/useBoardRepository";
import { Toolbar } from "@/features/whiteboard/Toolbar";
import {
  nextStrokeId,
  WhiteboardCanvas,
} from "@/features/whiteboard/WhiteboardCanvas";
import { useAsyncData } from "@/hooks/useAsyncData";
import { useTheme } from "@/hooks/useTheme";
import { showAlert } from "@/utils/dialog";

const SAVE_DELAY_MS = 600;

export default function WhiteboardScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { repo, userId } = useBoardRepository();
  const data = useAsyncData(() => repo.get(String(id)), [userId, String(id)]);

  if (data.status === "loading") return <LoadingState />;
  if (data.status === "error" || !data.data)
    return (
      <ErrorState message={t("whiteboard.loadError")} onRetry={data.reload} />
    );
  return <Editor board={data.data} repo={repo} />;
}

function Editor({ board, repo }: { board: Board; repo: BoardRepository }) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const [state, dispatch] = useReducer(
    boardReducer,
    board.strokes,
    initialBoardState,
  );
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<string>(INK_COLORS[0]);
  const [width, setWidth] = useState<number>(PEN_WIDTHS[1]);
  const [table, setTable] = useState({ rows: 3, cols: 3 });
  // Text tool: where the paper was tapped, while the words are being typed.
  const [textAt, setTextAt] = useState<Point | null>(null);
  const [draftText, setDraftText] = useState("");
  const [saved, setSaved] = useState(board.strokes); // the strokes last written (same identity as state when in sync)
  const [failed, setFailed] = useState(false);
  const latest = useRef({ strokes: state.strokes, saved: board.strokes });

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
      if (latest.current.strokes !== latest.current.saved)
        void save(latest.current.strokes);
    },
    [save],
  );
  const status = failed
    ? "error"
    : state.strokes === saved
      ? "saved"
      : "saving";

  const onTool = (next: Tool) => {
    setTool(next);
    if (next !== "text") setTextAt(null);
  };
  const addText = () => {
    const text = draftText.trim();
    if (!textAt || !text) return;
    dispatch({
      type: "add",
      stroke: {
        id: nextStrokeId(),
        kind: "text",
        color,
        width,
        points: [textAt],
        text,
      },
    });
    setTextAt(null);
    setDraftText("");
  };
  const onClear = () =>
    showAlert(t("whiteboard.clearTitle"), t("whiteboard.clearBody"), [
      { text: t("whiteboard.cancel"), style: "cancel" },
      {
        text: t("whiteboard.clear"),
        style: "destructive",
        onPress: () => dispatch({ type: "clear" }),
      },
    ]);

  return (
    <Screen scroll={false} edges={["bottom"]}>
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
        onUndo={() => dispatch({ type: "undo" })}
        onRedo={() => dispatch({ type: "redo" })}
        onClear={onClear}
        hint={
          tool === "text" && !textAt ? t("whiteboard.tapToWrite") : undefined
        }
      />
      {textAt ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: spacing.sm,
            alignItems: "flex-end",
          }}
        >
          <View style={{ flexGrow: 1, flexBasis: 200 }}>
            <Input
              label={t("whiteboard.textLabel")}
              value={draftText}
              onChangeText={setDraftText}
              placeholder={t("whiteboard.textPlaceholder")}
              maxLength={LIMITS.textLength}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={addText}
            />
          </View>
          <Button
            title={t("whiteboard.addText")}
            onPress={addText}
            disabled={!draftText.trim()}
          />
          <Button
            title={t("whiteboard.cancel")}
            variant="secondary"
            onPress={() => setTextAt(null)}
          />
        </View>
      ) : null}
      <WhiteboardCanvas
        strokes={state.strokes}
        tool={tool}
        color={color}
        width={width}
        onAdd={(stroke) => dispatch({ type: "add", stroke })}
        onErase={(ids) => dispatch({ type: "erase", ids })}
        onTextRequest={(at) => {
          setTextAt(at);
          setDraftText("");
        }}
        table={table}
        accessibilityLabel={t("whiteboard.canvasLabel")}
      />
      <View style={{ minHeight: spacing.xl }}>
        <Text
          variant="caption"
          color={status === "error" ? "error" : "textSecondary"}
          accessibilityLiveRegion="polite"
        >
          {status === "error"
            ? t("whiteboard.saveError")
            : status === "saving"
              ? t("whiteboard.saving")
              : t("whiteboard.saved")}
        </Text>
      </View>
    </Screen>
  );
}
