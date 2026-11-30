import { useEffect, useState } from 'react';
import { PanResponder, Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Ellipse, Path, Rect } from 'react-native-svg';

import { LIMITS, type Point, type Stroke, type StrokeKind, type Tool } from './model';
import { strokesHitBy } from './reducer';
import { compactPath } from './simplify';
import { boxOf, pathData } from './svg';

interface Props {
  strokes: Stroke[];
  tool: Tool;
  color: string;
  width: number;
  onAdd: (stroke: Stroke) => void;
  onErase: (ids: string[]) => void;
  accessibilityLabel: string;
}

let counter = 0;
const nextId = () => `s${Date.now().toString(36)}${(counter++).toString(36)}`;
const ERASER_RADIUS = 10;

// The paper is always white (ink colours are chosen against it), whatever the app theme is.
const PAPER = '#FFFFFF';

function StrokeShape({ stroke }: { stroke: Stroke }) {
  const common = { stroke: stroke.color, strokeWidth: stroke.width, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  if (stroke.kind === 'rect') return <Rect {...common} {...boxOf(stroke)} />;
  if (stroke.kind === 'ellipse') {
    const b = boxOf(stroke);
    return <Ellipse {...common} cx={b.x + b.width / 2} cy={b.y + b.height / 2} rx={b.width / 2} ry={b.height / 2} />;
  }
  const points = stroke.kind === 'line' ? [stroke.points[0]!, stroke.points[stroke.points.length - 1]!] : stroke.points;
  return <Path {...common} d={pathData(points)} />;
}

/**
 * Drawing surface shared by Android and web: react-native-svg renders, a PanResponder collects
 * mouse / touch / stylus movement (RN-web maps pointer input onto it). Positions are the start
 * point plus the gesture's offset, so they do not depend on which child the pointer is over.
 * Pressure is not available through this path (see docs/WHITEBOARD_ARCHITECTURE.md).
 */
interface Latest {
  strokes: Stroke[];
  tool: Tool;
  color: string;
  width: number;
  onAdd: (stroke: Stroke) => void;
  onErase: (ids: string[]) => void;
}

/** Gesture state outside React: handlers always see the newest props and nothing re-renders per move except the draft. */
class GestureController {
  latest: Latest = { strokes: [], tool: 'pen', color: '#111111', width: 5, onAdd: () => undefined, onErase: () => undefined };
  update(latest: Latest) {
    this.latest = latest;
  }

  private origin: Point = { x: 0, y: 0 };
  private points: Point[] = [];
  private erased = new Set<string>();
  readonly responder: ReturnType<typeof PanResponder.create>;

  constructor(
    private readonly setDraft: (s: Stroke | null) => void,
    private readonly setErased: (ids: string[]) => void,
  ) {
    this.responder = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        this.origin = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY };
        this.points = [this.origin];
        this.erased = new Set();
        if (this.latest.tool === 'eraser') this.eraseAt(this.origin);
        else this.setDraft(this.build());
      },
      onPanResponderMove: (_e, g) => {
        const p = this.at(g.dx, g.dy);
        if (this.latest.tool === 'eraser') return this.eraseAt(p);
        if (this.latest.tool === 'pen') {
          if (this.points.length >= LIMITS.pointsPerStroke * 4) return;
          this.points.push(p);
        } else this.points = [this.points[0]!, p];
        this.setDraft(this.build());
      },
      onPanResponderRelease: (_e, g) => {
        if (this.latest.tool === 'eraser') {
          const ids = [...this.erased];
          this.erased = new Set();
          this.setErased([]);
          if (ids.length > 0) this.latest.onErase(ids);
          return;
        }
        const end = this.at(g.dx, g.dy);
        this.points = this.latest.tool === 'pen' ? [...this.points, end] : [this.points[0]!, end];
        const stroke = this.build();
        this.setDraft(null);
        this.latest.onAdd(this.latest.tool === 'pen' ? { ...stroke, points: compactPath(stroke.points) } : stroke);
      },
      onPanResponderTerminate: () => {
        this.erased = new Set();
        this.setErased([]);
        this.setDraft(null);
      },
    });
  }

  private at(dx: number, dy: number): Point {
    return { x: this.origin.x + dx, y: this.origin.y + dy };
  }

  private eraseAt(p: Point) {
    const alive = this.latest.strokes.filter((s) => !this.erased.has(s.id));
    const hits = strokesHitBy(alive, p, ERASER_RADIUS);
    if (hits.length === 0) return;
    for (const id of hits) this.erased.add(id);
    this.setErased([...this.erased]);
  }

  private build(): Stroke {
    const { tool, color, width } = this.latest;
    const kind = (tool === 'eraser' ? 'pen' : tool) as StrokeKind;
    const list = this.points;
    return { id: nextId(), kind, color, width, points: kind === 'pen' ? list.slice() : [list[0]!, list[list.length - 1]!] };
  }
}

export function WhiteboardCanvas({ strokes, tool, color, width, onAdd, onErase, accessibilityLabel }: Props) {
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [erased, setErased] = useState<string[]>([]);
  const [controller] = useState(() => new GestureController(setDraft, setErased));
  useEffect(() => {
    controller.update({ strokes, tool, color, width, onAdd, onErase });
  });

  const hidden = new Set(erased);
  return (
    <View
      {...controller.responder.panHandlers}
      accessible
      accessibilityLabel={accessibilityLabel}
      style={[styles.paper, webOnly]}
    >
      <Svg width="100%" height="100%" pointerEvents="none">
        {strokes.filter((s) => !hidden.has(s.id)).map((s) => (
          <StrokeShape key={s.id} stroke={s} />
        ))}
        {draft ? <StrokeShape stroke={draft} /> : null}
      </Svg>
    </View>
  );
}

// Stop the browser from scrolling/zooming the page while drawing; keep the paper left-to-right.
const webOnly = (Platform.OS === 'web' ? { touchAction: 'none', userSelect: 'none', direction: 'ltr' } : { direction: 'ltr' }) as ViewStyle;

const styles = StyleSheet.create({
  paper: { flex: 1, minHeight: 240, backgroundColor: PAPER, borderRadius: 12, borderWidth: 1, borderColor: '#CBD5E1', overflow: 'hidden' },
});
