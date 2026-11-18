import type { GraphEdge, GraphNode } from './graph';

/**
 * A force layout in a few dozen lines, so the graph needs no library: nodes
 * push each other apart, links pull their ends together, a soft pull keeps
 * everything near the middle; it cools down step by step (d3-force's way).
 * Past a few hundred nodes the push is only counted between near cells.
 */
export interface Point {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Pinned by a drag: the layout leaves it where the hand put it. */
  fixed: boolean;
}

export interface Simulation {
  points: Map<string, Point>;
  alpha: number;
  /** One step; false once it has cooled down. */
  tick: () => boolean;
  /** Warm it up again (after a drag, or new nodes). */
  reheat: (alpha?: number) => void;
}

const LINK_DISTANCE = 70;
const CHARGE = 900;
const CELL = 160;

/** A stable first place for a node: on a spiral, in the order given — the same graph opens the same way. */
function seed(index: number): { x: number; y: number } {
  const angle = index * 2.399963;
  const radius = 12 * Math.sqrt(index + 1);
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

export function createSimulation(nodes: readonly GraphNode[], edges: readonly GraphEdge[], previous?: ReadonlyMap<string, Point>): Simulation {
  const points = new Map<string, Point>();
  nodes.forEach((node, index) => {
    const known = previous?.get(node.id);
    points.set(node.id, known ? { ...known } : { ...seed(index), vx: 0, vy: 0, fixed: false });
  });
  const list = [...points.entries()];
  const pairs = edges.flatMap((edge) => {
    const a = points.get(edge.source);
    const b = points.get(edge.target);
    return a && b ? [{ a, b, strength: edge.kind === 'link' ? 0.5 : edge.kind === 'place' ? 0.25 : 0.15 }] : [];
  });

  const sim: Simulation = {
    points,
    alpha: previous ? 0.4 : 1,
    tick: () => {
      if (sim.alpha < 0.005) return false;
      const alpha = sim.alpha;
      // Push apart.
      if (list.length <= 400) {
        const all = list.map(([, point]) => point);
        all.forEach((a, i) => {
          for (let j = i + 1; j < all.length; j++) {
            const b = all[j];
            if (b) repel(a, b, alpha);
          }
        });
      } else {
        const grid = new Map<string, Point[]>();
        for (const [, point] of list) {
          const key = `${Math.floor(point.x / CELL)}:${Math.floor(point.y / CELL)}`;
          const cell = grid.get(key);
          if (cell) cell.push(point);
          else grid.set(key, [point]);
        }
        for (const [key, cell] of grid) {
          const [cx, cy] = key.split(':').map(Number) as [number, number];
          for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
              const other = grid.get(`${cx + dx}:${cy + dy}`);
              if (!other) continue;
              for (const a of cell) for (const b of other) if (a !== b && (other !== cell || a.x < b.x || (a.x === b.x && a.y < b.y))) repel(a, b, alpha);
            }
          }
        }
      }
      // Pull along links.
      for (const { a, b, strength } of pairs) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.hypot(dx, dy) || 1;
        const force = ((distance - LINK_DISTANCE) / distance) * strength * alpha;
        a.vx += dx * force;
        a.vy += dy * force;
        b.vx -= dx * force;
        b.vy -= dy * force;
      }
      // Toward the middle, then move with friction.
      for (const [, point] of list) {
        point.vx -= point.x * 0.012 * alpha;
        point.vy -= point.y * 0.012 * alpha;
        if (point.fixed) {
          point.vx = 0;
          point.vy = 0;
          continue;
        }
        point.vx *= 0.6;
        point.vy *= 0.6;
        point.x += point.vx;
        point.y += point.vy;
      }
      sim.alpha *= 0.975;
      return true;
    },
    reheat: (alpha = 0.5) => {
      sim.alpha = Math.max(sim.alpha, alpha);
    },
  };
  return sim;
}

function repel(a: Point, b: Point, alpha: number): void {
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  let distance2 = dx * dx + dy * dy;
  if (distance2 < 1) {
    dx = (Math.random() - 0.5) * 2;
    dy = (Math.random() - 0.5) * 2;
    distance2 = dx * dx + dy * dy + 1;
  }
  if (distance2 > CELL * CELL * 4) return;
  const force = (CHARGE * alpha) / distance2;
  const distance = Math.sqrt(distance2);
  const fx = (dx / distance) * force;
  const fy = (dy / distance) * force;
  a.vx -= fx;
  a.vy -= fy;
  b.vx += fx;
  b.vy += fy;
}

/** Runs the layout to rest at once (tests, small local graphs). */
export function settle(sim: Simulation, maxTicks = 400): void {
  for (let i = 0; i < maxTicks && sim.tick(); i++);
}
