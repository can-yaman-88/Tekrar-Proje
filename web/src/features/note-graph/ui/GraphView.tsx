import { NOTE_KIND_LABEL, type NoteKind } from '@entities/note';
import { cn } from '@shared/lib/cn';
import { IconButton } from '@shared/ui';
import { Maximize, Minus, Plus } from 'lucide-react';
import { type PointerEvent, type WheelEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Graph, GraphNode } from '../model/graph';
import { createSimulation, type Simulation } from '../model/layout';

export type GraphColorBy = 'course' | 'tag' | 'kind';

export interface GraphViewProps {
  graph: Graph;
  colorBy: GraphColorBy;
  /** A course's own colour (the library's), when it has one. */
  courseColors: ReadonlyMap<string, string | null>;
  onOpen: (node: GraphNode) => void;
  /** The note the local graph is drawn around. */
  focusId?: string | null;
  className?: string;
  /** Names on every node, not only on the ones that matter at this zoom. */
  allLabels?: boolean;
}

const PALETTE = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#4f46e5'];
const KIND_COLOR: Record<NoteKind, string> = {
  general: '#64748b',
  lecture: '#2563eb',
  concept: '#7c3aed',
  feynman: '#d97706',
  daily: '#16a34a',
  canvas: '#0891b2',
};

/** A word's colour from the palette, the same every time. */
function hashColor(text: string): string {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length] ?? '#2563eb';
}

interface View {
  x: number;
  y: number;
  k: number;
}

const radiusOf = (node: GraphNode): number => (node.kind === 'course' ? 11 : node.kind === 'topic' ? 7 : 4 + Math.min(8, Math.sqrt(node.degree) * 1.6));

/**
 * The knowledge graph, drawn: notes as dots sized by their links, topics and
 * courses around them, coloured by course, tag or kind. Drag to move a dot or
 * the whole graph, wheel or the buttons to zoom; hovering lights a note and
 * its neighbours up, a click opens it.
 */
export function GraphView({ graph, colorBy, courseColors, onOpen, focusId = null, className, allLabels = false }: GraphViewProps) {
  const svg = useRef<SVGSVGElement | null>(null);
  const [, setFrame] = useState(0);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [hover, setHover] = useState<string | null>(null);
  const fitted = useRef(false);
  const drag = useRef<{ kind: 'node'; id: string; moved: boolean } | { kind: 'pan'; x: number; y: number; vx: number; vy: number } | null>(null);

  // A new graph keeps the places its nodes already had.
  const [layout, setLayout] = useState<{ graph: Graph; simulation: Simulation }>(() => ({ graph, simulation: createSimulation(graph.nodes, graph.edges) }));
  let simulation = layout.simulation;
  if (layout.graph !== graph) {
    simulation = createSimulation(graph.nodes, graph.edges, layout.simulation.points);
    setLayout({ graph, simulation });
  }

  const fit = useCallback(() => {
    const box = svg.current?.getBoundingClientRect();
    const points = [...simulation.points.values()];
    if (!box || points.length === 0) return;
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const minX = Math.min(...xs) - 40;
    const maxX = Math.max(...xs) + 40;
    const minY = Math.min(...ys) - 40;
    const maxY = Math.max(...ys) + 40;
    const k = Math.min(2, Math.max(0.15, Math.min(box.width / (maxX - minX), box.height / (maxY - minY))));
    setView({ k, x: box.width / 2 - ((minX + maxX) / 2) * k, y: box.height / 2 - ((minY + maxY) / 2) * k });
  }, [simulation]);

  // The layout runs on animation frames until it cools down; the first time it settles, the view fits it.
  useEffect(() => {
    let raf = 0;
    let ticks = 0;
    const step = () => {
      let moving = false;
      for (let i = 0; i < 2; i++) moving = simulation.tick() || moving;
      ticks++;
      setFrame((frame) => frame + 1);
      if (!fitted.current && (ticks === 25 || !moving)) {
        fitted.current = true;
        fit();
      }
      if (moving) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [fit, simulation]);

  const neighbours = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const edge of graph.edges) {
      map.set(edge.source, (map.get(edge.source) ?? new Set()).add(edge.target));
      map.set(edge.target, (map.get(edge.target) ?? new Set()).add(edge.source));
    }
    return map;
  }, [graph.edges]);

  const colorOf = (node: GraphNode): string => {
    if (node.kind === 'ghost') return '#94a3b8';
    if (colorBy === 'kind') return node.noteKind ? KIND_COLOR[node.noteKind] : node.kind === 'topic' ? '#0f766e' : '#334155';
    if (colorBy === 'tag') return node.tags[0] ? hashColor(node.tags[0].toLocaleLowerCase('tr')) : '#94a3b8';
    return node.courseId ? (courseColors.get(node.courseId) ?? hashColor(node.courseId)) : '#94a3b8';
  };

  const restart = () => {
    simulation.reheat(0.3);
    let raf = 0;
    const step = () => {
      const moving = simulation.tick();
      setFrame((frame) => frame + 1);
      if (moving) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  };

  const toGraph = (event: { clientX: number; clientY: number }) => {
    const box = svg.current?.getBoundingClientRect();
    return { x: (event.clientX - (box?.left ?? 0) - view.x) / view.k, y: (event.clientY - (box?.top ?? 0) - view.y) / view.k };
  };

  const onWheel = (event: WheelEvent<SVGSVGElement>) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return;
    const k = Math.min(4, Math.max(0.1, view.k * (event.deltaY < 0 ? 1.12 : 1 / 1.12)));
    const px = event.clientX - box.left;
    const py = event.clientY - box.top;
    setView({ k, x: px - ((px - view.x) / view.k) * k, y: py - ((py - view.y) / view.k) * k });
  };
  const zoom = (by: number) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return;
    const k = Math.min(4, Math.max(0.1, view.k * by));
    setView({ k, x: box.width / 2 - ((box.width / 2 - view.x) / view.k) * k, y: box.height / 2 - ((box.height / 2 - view.y) / view.k) * k });
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    const target = (event.target as Element).closest('[data-node]');
    const id = target?.getAttribute('data-node');
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    if (id) {
      drag.current = { kind: 'node', id, moved: false };
      const point = simulation.points.get(id);
      if (point) point.fixed = true;
    } else {
      drag.current = { kind: 'pan', x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
    }
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current) return;
    if (current.kind === 'pan') {
      setView((was) => ({ ...was, x: current.vx + event.clientX - current.x, y: current.vy + event.clientY - current.y }));
      return;
    }
    const point = simulation.points.get(current.id);
    if (!point) return;
    const at = toGraph(event);
    point.x = at.x;
    point.y = at.y;
    current.moved = true;
    setFrame((frame) => frame + 1);
  };
  const onPointerUp = () => {
    const current = drag.current;
    drag.current = null;
    if (current?.kind !== 'node') return;
    const point = simulation.points.get(current.id);
    if (point) point.fixed = false;
    if (current.moved) {
      restart();
      return;
    }
    const node = graph.nodes.find((one) => one.id === current.id);
    if (node && node.kind !== 'ghost') onOpen(node);
  };

  const lit = hover ? new Set([hover, ...(neighbours.get(hover) ?? [])]) : null;
  const showLabel = (node: GraphNode) => allLabels || view.k > 1.1 || node.kind !== 'note' || node.degree >= 4 || node.id === focusId || lit?.has(node.id);

  return (
    <div className={cn('relative overflow-hidden rounded-xl border border-border bg-surface', className)}>
      <svg
        ref={svg}
        role="img"
        aria-label={`Bilgi grafiği: ${graph.nodes.length} düğüm, ${graph.edges.length} bağlantı`}
        className="block h-full w-full touch-none select-none"
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
      >
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {graph.edges.map((edge) => {
            const a = simulation.points.get(edge.source);
            const b = simulation.points.get(edge.target);
            if (!a || !b) return null;
            const on = lit ? lit.has(edge.source) && lit.has(edge.target) : true;
            return (
              <line
                key={`${edge.source}|${edge.target}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                strokeWidth={(edge.kind === 'link' ? 1.2 : 0.8) / Math.sqrt(view.k)}
                strokeDasharray={edge.kind === 'structure' ? '4 3' : undefined}
                className={cn(edge.kind === 'link' ? 'stroke-border-strong' : 'stroke-border-strong', !on && 'opacity-10')}
              />
            );
          })}
          {graph.nodes.map((node) => {
            const point = simulation.points.get(node.id);
            if (!point) return null;
            const r = radiusOf(node);
            const color = colorOf(node);
            const dim = lit ? !lit.has(node.id) : false;
            return (
              <g
                key={node.id}
                data-node={node.id}
                transform={`translate(${point.x},${point.y})`}
                className={cn('cursor-pointer transition-opacity', dim && 'opacity-15')}
                onPointerEnter={() => setHover(node.id)}
                onPointerLeave={() => setHover((was) => (was === node.id ? null : was))}
              >
                <title>
                  {node.label}
                  {node.kind === 'note' && node.noteKind ? ` · ${NOTE_KIND_LABEL[node.noteKind]}` : node.kind === 'topic' ? ' · konu' : node.kind === 'course' ? ' · ders' : ' · henüz yazılmamış not'}
                </title>
                <circle
                  r={r}
                  fill={node.kind === 'ghost' || node.kind === 'topic' || node.kind === 'course' ? 'var(--surface)' : color}
                  stroke={color}
                  strokeWidth={node.kind === 'note' ? 0 : node.kind === 'course' ? 3 : 2}
                  strokeDasharray={node.kind === 'ghost' ? '2 2' : undefined}
                />
                {node.id === focusId ? <circle r={r + 4} fill="none" stroke={color} strokeWidth={1.5} /> : null}
                {showLabel(node) ? (
                  <text
                    y={r + 11 / view.k}
                    textAnchor="middle"
                    className={cn('pointer-events-none fill-fg', node.kind === 'note' ? 'font-normal' : 'font-semibold')}
                    style={{ fontSize: `${(node.kind === 'course' ? 12 : 10.5) / Math.max(0.6, view.k)}px` }}
                  >
                    {node.label.length > 32 ? `${node.label.slice(0, 31)}…` : node.label}
                  </text>
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>
      <div className="absolute right-2 bottom-2 flex gap-1 rounded-lg border border-border bg-surface/90 p-0.5 backdrop-blur">
        <IconButton size="sm" icon={Plus} label="Yakınlaştır" onClick={() => zoom(1.25)} />
        <IconButton size="sm" icon={Minus} label="Uzaklaştır" onClick={() => zoom(0.8)} />
        <IconButton size="sm" icon={Maximize} label="Sığdır" onClick={fit} />
      </div>
    </div>
  );
}
