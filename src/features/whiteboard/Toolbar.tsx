import { Pressable, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Icon, Text, type IconName } from "@/components/ui";
import { MIN_TOUCH_TARGET } from "@/constants/app";
import { useTheme } from "@/hooks/useTheme";
import { isolateLtr } from "@/utils/bidi";

import { INK_COLORS, PEN_WIDTHS, TABLE_SIZES, type Tool } from "./model";

const TOOLS: { tool: Tool; icon: IconName }[] = [
  { tool: "pen", icon: "brush-outline" },
  { tool: "line", icon: "remove-outline" },
  { tool: "rect", icon: "square-outline" },
  { tool: "ellipse", icon: "ellipse-outline" },
  { tool: "text", icon: "text-outline" },
  { tool: "table", icon: "grid-outline" },
  { tool: "eraser", icon: "close-circle-outline" },
];

interface Props {
  tool: Tool;
  color: string;
  width: number;
  canUndo: boolean;
  canRedo: boolean;
  onTool: (tool: Tool) => void;
  table: { rows: number; cols: number };
  onTable: (size: { rows: number; cols: number }) => void;
  onColor: (color: string) => void;
  onWidth: (width: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  /** Shown in the options row when the current tool has no options (e.g. how to use the text tool). */
  hint?: string;
}

export function Toolbar(p: Props) {
  const { t } = useTranslation();
  const { colors, spacing, radius } = useTheme();
  const toolName: Record<Tool, string> = {
    pen: t("whiteboard.tool.pen"),
    line: t("whiteboard.tool.line"),
    rect: t("whiteboard.tool.rect"),
    ellipse: t("whiteboard.tool.ellipse"),
    text: t("whiteboard.tool.text"),
    table: t("whiteboard.tool.table"),
    eraser: t("whiteboard.tool.eraser"),
  };
  const colorName: Record<string, string> = {
    "#111111": t("whiteboard.color.#111111"),
    "#0F766E": t("whiteboard.color.#0F766E"),
    "#C62828": t("whiteboard.color.#C62828"),
    "#1D4ED8": t("whiteboard.color.#1D4ED8"),
    "#B7791F": t("whiteboard.color.#B7791F"),
  };
  const widthName: Record<number, string> = {
    2: t("whiteboard.width.2"),
    5: t("whiteboard.width.5"),
    10: t("whiteboard.width.10"),
  };

  const button = (selected: boolean, disabled = false) => [
    styles.button,
    {
      borderRadius: radius.md,
      borderColor: selected ? colors.primary : colors.borderStrong,
      backgroundColor: selected ? colors.primaryMuted : colors.surface,
      opacity: disabled ? 0.4 : 1,
    },
  ];

  return (
    <View style={{ gap: spacing.sm }}>
      <View style={[styles.row, { gap: spacing.sm }]}>
        {TOOLS.map(({ tool, icon }) => (
          <Pressable
            key={tool}
            accessibilityRole="button"
            accessibilityLabel={toolName[tool]}
            accessibilityState={{ selected: p.tool === tool }}
            onPress={() => p.onTool(tool)}
            style={button(p.tool === tool)}
          >
            <Icon name={icon} color={p.tool === tool ? "primary" : "text"} />
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("whiteboard.undo")}
          accessibilityState={{ disabled: !p.canUndo }}
          disabled={!p.canUndo}
          onPress={p.onUndo}
          style={button(false, !p.canUndo)}
        >
          <Icon name="arrow-undo-outline" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("whiteboard.redo")}
          accessibilityState={{ disabled: !p.canRedo }}
          disabled={!p.canRedo}
          onPress={p.onRedo}
          style={button(false, !p.canRedo)}
        >
          <Icon name="arrow-redo-outline" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("whiteboard.clear")}
          onPress={p.onClear}
          style={button(false)}
        >
          <Icon name="trash-outline" />
        </Pressable>
      </View>
      <View style={[styles.row, { gap: spacing.sm }]}>
        {INK_COLORS.map((c) => (
          <Pressable
            key={c}
            accessibilityRole="button"
            accessibilityLabel={colorName[c]}
            accessibilityState={{ selected: p.color === c }}
            onPress={() => p.onColor(c)}
            style={button(p.color === c)}
          >
            <View style={[styles.swatch, { backgroundColor: c }]} />
          </Pressable>
        ))}
        {PEN_WIDTHS.map((w) => (
          <Pressable
            key={w}
            accessibilityRole="button"
            accessibilityLabel={widthName[w]}
            accessibilityState={{ selected: p.width === w }}
            onPress={() => p.onWidth(w)}
            style={button(p.width === w)}
          >
            <View
              style={{
                width: 24,
                height: w,
                borderRadius: w,
                backgroundColor: colors.text,
              }}
            />
            <Text variant="caption" color="textSecondary" style={styles.hidden}>
              {widthName[w]}
            </Text>
          </Pressable>
        ))}
      </View>
      {/* Always the same height, so choosing a tool never moves or shrinks the paper below. */}
      <View testID="whiteboard-options" style={styles.options}>
        {p.tool === "table" ? (
          <View
            style={[styles.row, { gap: spacing.sm }]}
            accessibilityRole="radiogroup"
            accessibilityLabel={t("whiteboard.tableSize")}
          >
            {TABLE_SIZES.map((size) => {
              const on =
                p.table.rows === size.rows && p.table.cols === size.cols;
              const label = t("whiteboard.tableDims", {
                rows: size.rows,
                cols: size.cols,
              });
              return (
                <Pressable
                  key={`${size.rows}x${size.cols}`}
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityState={{ checked: on }}
                  onPress={() => p.onTable(size)}
                  style={[button(on), { paddingHorizontal: spacing.md }]}
                >
                  <Text variant="bodyStrong" color={on ? "primary" : "text"}>
                    {isolateLtr(label)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : p.hint ? (
          <Text variant="caption" color="textSecondary">
            {p.hint}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap" },
  button: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  swatch: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#00000033",
  },
  options: { minHeight: MIN_TOUCH_TARGET, justifyContent: "center" },
  hidden: { position: "absolute", width: 1, height: 1, opacity: 0 },
});
