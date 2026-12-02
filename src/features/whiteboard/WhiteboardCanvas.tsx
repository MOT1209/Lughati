import { useEffect, useState } from 'react';
import { PanResponder, Platform, StyleSheet, View, type GestureResponderEvent, type ViewStyle } from 'react-native';
import Svg, { Ellipse, G, Path, Rect, Text as SvgText } from 'react-native-svg';

import { fontFamilies } from '@/theme/typography';

import { eraseAlong, pinchView, strokeBounds, toWorld, topStrokeAt, translateStroke, type View as BoardView } from './geometry';
import { LIMITS, textSize, type Point, type Stroke, type StrokeKind, type Tool } from './model';
import { compactPath } from './simplify';
import { boxOf, pathData } from './svg';

interface Props {
  strokes: Stroke[];
  tool: Tool;
  color: string;
  width: number;
  /** How the paper is shown (zoom and position); changed by a two-finger pinch or drag. */
  view: BoardView;
  onView: (view: BoardView) => void;
  /** Size of the drawing area on screen, reported on layout (for "show all" and zoom buttons). */
  onSize?: (size: { width: number; height: number }) => void;
  onAdd: (stroke: Stroke) => void;
  /** The eraser's result after one gesture (free-hand strokes may be cut, shapes removed). */
  onReplace: (strokes: Stroke[]) => void;
  /** Select tool. */
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onMove: (id: string, dx: number, dy: number) => void;
  /** Text tool: the paper was tapped at this point; the editor asks for the words. */
  onTextRequest: (at: Point) => void;
  /** Table tool: grid size of the next table. */
  table: { rows: number; cols: number };
  accessibilityLabel: string;
}

let counter = 0;
const nextId = () => `s${Date.now().toString(36)}${(counter++).toString(36)}`;
export const nextStrokeId = nextId;
/** Eraser and selection reach, in screen points (divided by the zoom, so it feels the same at any zoom). */
const ERASER_RADIUS = 10;
const SELECT_RADIUS = 14;

// The paper is always white (ink colours are chosen against it), whatever the app theme is.
const PAPER = '#FFFFFF';
const SELECTION = '#2563EB';

/** One stroke as SVG (also used read-only by the tutor's board lessons). */
export function StrokeShape({ stroke }: { stroke: Stroke }) {
  const common = { stroke: stroke.color, strokeWidth: stroke.width, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  if (stroke.kind === 'text') {
    const p = stroke.points[0]!;
    const size = textSize(stroke.width);
    // Arabic and Latin both render correctly: the browser / native text engine does the shaping.
    return (
      <SvgText x={p.x} y={p.y + size} fontSize={size} fill={stroke.color} fontFamily={fontFamilies.bold}>
        {stroke.text ?? ''}
      </SvgText>
    );
  }
  if (stroke.kind === 'table') {
    const b = boxOf(stroke);
    const rows = stroke.rows ?? 3;
    const cols = stroke.cols ?? 3;
    let d = '';
    for (let i = 1; i < rows; i += 1) d += `M${b.x} ${b.y + (b.height * i) / rows}h${b.width}`;
    for (let i = 1; i < cols; i += 1) d += `M${b.x + (b.width * i) / cols} ${b.y}v${b.height}`;
    return (
      <>
        <Rect {...common} {...b} />
        {d ? <Path {...common} d={d} /> : null}
      </>
    );
  }
  if (stroke.kind === 'rect') return <Rect {...common} {...boxOf(stroke)} />;
  if (stroke.kind === 'ellipse') {
    const b = boxOf(stroke);
    return <Ellipse {...common} cx={b.x + b.width / 2} cy={b.y + b.height / 2} rx={b.width / 2} ry={b.height / 2} />;
  }
  const points = stroke.kind === 'line' ? [stroke.points[0]!, stroke.points[stroke.points.length - 1]!] : stroke.points;
  return <Path {...common} d={pathData(points)} />;
}

interface Latest {
  strokes: Stroke[];
  tool: Tool;
  color: string;
  width: number;
  view: BoardView;
  table: { rows: number; cols: number };
  onView: (view: BoardView) => void;
  onAdd: (stroke: Stroke) => void;
  onReplace: (strokes: Stroke[]) => void;
  onSelect: (id: string | null) => void;
  onMove: (id: string, dx: number, dy: number) => void;
  onTextRequest: (at: Point) => void;
}

type Mode = 'idle' | 'draw' | 'erase' | 'move' | 'pinch' | 'done';
const noop = () => undefined;

interface Fingers {
  mid: Point;
  distance: number;
}

/**
 * Drawing surface shared by Android and web: react-native-svg renders, a PanResponder collects
 * mouse / touch / stylus movement (RN-web maps pointer input onto it). One finger uses the current
 * tool; a second finger turns the gesture into a pinch (zoom) and drag (move the paper) and drops
 * whatever the first finger had started. Screen positions are converted to paper ("world")
 * coordinates, so strokes keep their place at any zoom and on any screen size.
 * Pressure is not available through this path (see docs/WHITEBOARD_ARCHITECTURE.md).
 */
class GestureController {
  latest: Latest = {
    strokes: [],
    tool: 'pen',
    color: '#111111',
    width: 5,
    view: { scale: 1, x: 0, y: 0 },
    table: { rows: 3, cols: 3 },
    onView: noop,
    onAdd: noop,
    onReplace: noop,
    onSelect: noop,
    onMove: noop,
    onTextRequest: noop,
  };
  update(latest: Latest) {
    this.latest = latest;
  }

  private mode: Mode = 'idle';
  /** Screen position of the first finger at the start, and the view the gesture started with. */
  private origin: Point = { x: 0, y: 0 };
  private pageOrigin: Point = { x: 0, y: 0 };
  private startView: BoardView = { scale: 1, x: 0, y: 0 };
  private points: Point[] = [];
  private lastErase: Point = { x: 0, y: 0 };
  private work: Stroke[] = [];
  private moving: { id: string; from: Point; dx: number; dy: number } | null = null;
  private pinchFrom: Fingers | null = null;
  readonly responder: ReturnType<typeof PanResponder.create>;

  constructor(
    private readonly setDraft: (s: Stroke | null) => void,
    private readonly setPreview: (s: Stroke[] | null) => void,
    private readonly setMoving: (m: { id: string; dx: number; dy: number } | null) => void,
  ) {
    this.responder = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => this.start(e),
      onPanResponderMove: (e, g) => this.move(e, g.dx, g.dy),
      onPanResponderRelease: (_e, g) => this.end(g.dx, g.dy),
      onPanResponderTerminate: () => this.reset(),
    });
  }

  private fingers(e: GestureResponderEvent): Fingers | null {
    const touches = e.nativeEvent.touches ?? [];
    if (touches.length < 2) return null;
    const a = { x: touches[0]!.pageX - this.pageOrigin.x, y: touches[0]!.pageY - this.pageOrigin.y };
    const b = { x: touches[1]!.pageX - this.pageOrigin.x, y: touches[1]!.pageY - this.pageOrigin.y };
    return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.hypot(b.x - a.x, b.y - a.y) };
  }

  private world(screen: Point): Point {
    return toWorld(this.startView, screen);
  }

  private start(e: GestureResponderEvent) {
    const { locationX, locationY, pageX, pageY } = e.nativeEvent;
    this.origin = { x: locationX, y: locationY };
    this.pageOrigin = { x: pageX - locationX, y: pageY - locationY };
    this.startView = this.latest.view;
    const two = this.fingers(e);
    if (two) return this.startPinch(two);

    const at = this.world(this.origin);
    const { tool } = this.latest;
    if (tool === 'text') {
      this.mode = 'done';
      this.latest.onTextRequest(at);
    } else if (tool === 'eraser') {
      this.mode = 'erase';
      this.work = this.latest.strokes;
      this.lastErase = at;
      this.eraseTo(at);
    } else if (tool === 'select') {
      const id = topStrokeAt(this.latest.strokes, at, SELECT_RADIUS / this.startView.scale);
      this.latest.onSelect(id);
      this.mode = id ? 'move' : 'done';
      this.moving = id ? { id, from: at, dx: 0, dy: 0 } : null;
    } else {
      this.mode = 'draw';
      this.points = [at];
      this.setDraft(this.build());
    }
  }

  private startPinch(two: Fingers) {
    this.clearWork();
    this.mode = 'pinch';
    this.startView = this.latest.view;
    this.pinchFrom = two;
  }

  private move(e: GestureResponderEvent, dx: number, dy: number) {
    const two = this.fingers(e);
    if (two) {
      if (this.mode !== 'pinch' || !this.pinchFrom) return this.startPinch(two);
      return this.latest.onView(pinchView(this.startView, this.pinchFrom, two));
    }
    if (this.mode !== 'draw' && this.mode !== 'erase' && this.mode !== 'move') return;
    const p = this.world({ x: this.origin.x + dx, y: this.origin.y + dy });
    if (this.mode === 'erase') return this.eraseTo(p);
    if (this.mode === 'move') {
      if (!this.moving) return;
      this.moving = { ...this.moving, dx: p.x - this.moving.from.x, dy: p.y - this.moving.from.y };
      return this.setMoving({ id: this.moving.id, dx: this.moving.dx, dy: this.moving.dy });
    }
    if (this.latest.tool === 'pen') {
      if (this.points.length >= LIMITS.pointsPerStroke * 4) return;
      this.points.push(p);
    } else this.points = [this.points[0]!, p];
    this.setDraft(this.build());
  }

  private end(dx: number, dy: number) {
    if (this.mode === 'erase') {
      const result = this.work;
      this.clearWork();
      if (result !== this.latest.strokes) this.latest.onReplace(result);
    } else if (this.mode === 'move' && this.moving) {
      const { id, dx: mx, dy: my } = this.moving;
      this.clearWork();
      if (mx !== 0 || my !== 0) this.latest.onMove(id, mx, my);
    } else if (this.mode === 'draw') {
      const end = this.world({ x: this.origin.x + dx, y: this.origin.y + dy });
      this.points = this.latest.tool === 'pen' ? [...this.points, end] : [this.points[0]!, end];
      const stroke = this.build();
      this.setDraft(null);
      this.latest.onAdd(this.latest.tool === 'pen' ? { ...stroke, points: compactPath(stroke.points) } : stroke);
    }
    this.mode = 'idle';
    this.pinchFrom = null;
  }

  private reset() {
    this.clearWork();
    this.mode = 'idle';
    this.pinchFrom = null;
  }

  /** Drops whatever the current gesture had started (a second finger arrived, or it was cancelled). */
  private clearWork() {
    this.setDraft(null);
    this.setPreview(null);
    this.setMoving(null);
    this.work = [];
    this.moving = null;
    this.points = [];
  }

  private eraseTo(p: Point) {
    const next = eraseAlong(this.work, this.lastErase, p, ERASER_RADIUS / this.startView.scale, nextId);
    this.lastErase = p;
    if (next === this.work) return;
    this.work = next;
    this.setPreview(next);
  }

  private build(): Stroke {
    const { tool, color, width, table } = this.latest;
    const kind = (tool === 'eraser' || tool === 'text' || tool === 'select' ? 'pen' : tool) as StrokeKind;
    const list = this.points;
    const stroke: Stroke = { id: nextId(), kind, color, width, points: kind === 'pen' ? list.slice() : [list[0]!, list[list.length - 1]!] };
    if (kind === 'table') {
      stroke.rows = table.rows;
      stroke.cols = table.cols;
    }
    return stroke;
  }
}

export function WhiteboardCanvas(props: Props) {
  const { strokes, tool, color, width, view, table, selectedId, onSize, accessibilityLabel } = props;
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [preview, setPreview] = useState<Stroke[] | null>(null);
  const [moving, setMoving] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [controller] = useState(() => new GestureController(setDraft, setPreview, setMoving));
  useEffect(() => {
    controller.update({
      strokes,
      tool,
      color,
      width,
      view,
      table,
      onView: props.onView,
      onAdd: props.onAdd,
      onReplace: props.onReplace,
      onSelect: props.onSelect,
      onMove: props.onMove,
      onTextRequest: props.onTextRequest,
    });
  });

  const shown = (preview ?? strokes).map((s) => (moving && s.id === moving.id ? translateStroke(s, moving.dx, moving.dy) : s));
  const selected = tool === 'select' && selectedId ? shown.find((s) => s.id === selectedId) : undefined;
  const pad = 6 / view.scale;
  const box = selected ? strokeBounds(selected) : null;

  return (
    <View
      {...controller.responder.panHandlers}
      accessible
      accessibilityLabel={accessibilityLabel}
      onLayout={(e) => onSize?.({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      style={[styles.paper, webOnly]}
    >
      <Svg width="100%" height="100%" pointerEvents="none">
        <G transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
          {shown.map((s) => (
            <StrokeShape key={s.id} stroke={s} />
          ))}
          {draft ? <StrokeShape stroke={draft} /> : null}
          {box ? (
            <Rect
              testID="whiteboard-selection"
              x={box.x - pad}
              y={box.y - pad}
              width={box.width + pad * 2}
              height={box.height + pad * 2}
              stroke={SELECTION}
              strokeWidth={1.5 / view.scale}
              strokeDasharray={`${6 / view.scale} ${4 / view.scale}`}
              fill="none"
            />
          ) : null}
        </G>
      </Svg>
    </View>
  );
}

// Stop the browser from scrolling/zooming the page while drawing; keep the paper left-to-right.
const webOnly = (Platform.OS === 'web' ? { touchAction: 'none', userSelect: 'none', direction: 'ltr' } : { direction: 'ltr' }) as ViewStyle;

const styles = StyleSheet.create({
  paper: { flex: 1, minHeight: 240, backgroundColor: PAPER, borderRadius: 12, borderWidth: 1, borderColor: '#CBD5E1', overflow: 'hidden' },
});
