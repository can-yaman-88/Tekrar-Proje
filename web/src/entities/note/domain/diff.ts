/**
 * Line by line, what changed between two versions of a note: the lines both
 * keep, the ones taken out, the ones put in — Myers' shortest edit script, so
 * a small change in a long note costs little.
 */
export type DiffKind = 'same' | 'add' | 'remove';

export interface DiffLine {
  kind: DiffKind;
  text: string;
}

/** Past this many edits the two texts are read as wholly different (a rewrite): every old line out, every new one in. */
const MAX_EDITS = 4_000;

function editScript(a: readonly string[], b: readonly string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDITS);
  const offset = max + 1;
  let v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice());
    const next = v.slice();
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0))) x = v[offset + k + 1] ?? 0;
      else x = (v[offset + k - 1] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      next[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    v = next;
  }
  if (found < 0) return [...a.map((text): DiffLine => ({ kind: 'remove', text })), ...b.map((text): DiffLine => ({ kind: 'add', text }))];

  // Walk back from the end through the kept frontiers.
  const out: DiffLine[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const frontier = trace[d] as Int32Array;
    const k = x - y;
    const down = k === -d || (k !== d && (frontier[offset + k - 1] ?? 0) < (frontier[offset + k + 1] ?? 0));
    const prevK = down ? k + 1 : k - 1;
    const prevX = frontier[offset + prevK] ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      out.push({ kind: 'same', text: a[x - 1] ?? '' });
      x--;
      y--;
    }
    if (down) out.push({ kind: 'add', text: b[y - 1] ?? '' });
    else out.push({ kind: 'remove', text: a[x - 1] ?? '' });
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    out.push({ kind: 'same', text: a[x - 1] ?? '' });
    x--;
    y--;
  }
  return out.reverse();
}

/** The lines of `before` and `after`, each marked kept, taken out or put in. */
export function diffLines(before: string, after: string): DiffLine[] {
  if (before === after) return before === '' ? [] : before.split('\n').map((text) => ({ kind: 'same', text }));
  return editScript(before === '' ? [] : before.split('\n'), after === '' ? [] : after.split('\n'));
}

/** How many lines came in and went out. */
export function diffCounts(lines: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === 'add') added++;
    else if (line.kind === 'remove') removed++;
  }
  return { added, removed };
}

/** A diff with long runs of kept lines folded to `context` lines around each change; `null` marks a fold. */
export function withContext(lines: readonly DiffLine[], context = 2): (DiffLine | { kind: 'fold'; count: number })[] {
  const near = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, index) => {
    if (line.kind === 'same') return;
    for (let at = Math.max(0, index - context); at <= Math.min(lines.length - 1, index + context); at++) near[at] = true;
  });
  const out: (DiffLine | { kind: 'fold'; count: number })[] = [];
  let folded = 0;
  lines.forEach((line, index) => {
    if (near[index]) {
      if (folded > 0) out.push({ kind: 'fold', count: folded });
      folded = 0;
      out.push(line);
    } else {
      folded++;
    }
  });
  if (folded > 0) out.push({ kind: 'fold', count: folded });
  return out;
}
