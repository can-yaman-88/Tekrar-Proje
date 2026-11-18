import { useEffect, useRef } from 'react';
import { type FocusPalette, withAlpha } from './focusPalette';

/*
 * Focus Timer's backdrop, on the web: a dark grid with streaks of neon light
 * running along it — like rain, in straight lines, left, right, up and down.
 * The palette is the timer's (deep navy and cyan, or the neon skin's greens).
 *
 * Every streak's position is a pure function of time — its lane changes each
 * time it leaves the screen, picked by a hash — so a frame is drawn from the
 * clock alone, and a new palette carries on from the same moment. Frames are
 * capped at 30 a second; with reduced motion asked for, one still frame is
 * drawn and nothing moves.
 */

const STREAK_COUNT = 24;
const GRID_STEP = 48;
const FRAME_MS = 33;
/** Where a still (or first) frame is taken from: some streaks are already mid-screen. */
const STILL_FRAME_SECONDS = 7;

interface Streak {
  seed: number;
  vertical: boolean;
  forward: boolean;
  /** px per second. */
  speed: number;
  length: number;
  width: number;
  tone: 'neon' | 'accent' | 'neonDim' | 'deep';
  alpha: number;
  phase: number;
}

/** A small seeded generator, so every page load draws the same streaks. */
function seeded(seed: number): () => number {
  let state = (seed * 7919 + 13) >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function createStreak(seed: number): Streak {
  const random = seeded(seed);
  const pick = Math.floor(random() * 20);
  const tone = pick <= 9 ? 'neon' : pick <= 12 ? 'accent' : pick <= 16 ? 'neonDim' : 'deep';
  return {
    seed,
    vertical: seed % 2 === 0,
    forward: random() < 0.5,
    speed: 70 + random() * 330,
    length: 50 + random() * 190,
    width: 1 + random() * 1.3,
    tone,
    alpha: 0.45 + random() * 0.5,
    phase: random(),
  };
}

const STREAKS = Array.from({ length: STREAK_COUNT }, (_, index) => createStreak(index));

/** A cheap, stable hash: the lane a streak takes on its n-th run. */
function laneFraction(seed: number, run: number): number {
  let x = (Math.imul(seed, 374_761_393) + Math.imul(run, 668_265_263)) | 0;
  x = Math.imul(x ^ (x >>> 13), 1_274_126_177);
  x ^= x >>> 16;
  return (x & 0x7fffffff) / 0x7fffffff;
}

function drawFrame(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  seconds: number,
  palette: FocusPalette,
  intensity: number,
) {
  context.fillStyle = palette.void;
  context.fillRect(0, 0, width, height);
  for (const [x, y, alpha] of [
    [0, 0, 0.32],
    [width, height, 0.26],
  ] as const) {
    const corner = context.createRadialGradient(x, y, 0, x, y, 420);
    corner.addColorStop(0, withAlpha(palette.deep, alpha));
    corner.addColorStop(1, 'rgba(0,0,0,0)');
    context.fillStyle = corner;
    context.fillRect(0, 0, width, height);
  }

  context.strokeStyle = withAlpha(palette.line, 0.16);
  context.lineWidth = 1;
  context.beginPath();
  for (let x = GRID_STEP / 2; x < width; x += GRID_STEP) {
    context.moveTo(x, 0);
    context.lineTo(x, height);
  }
  for (let y = GRID_STEP / 2; y < height; y += GRID_STEP) {
    context.moveTo(0, y);
    context.lineTo(width, y);
  }
  context.stroke();

  context.lineCap = 'round';
  for (const streak of STREAKS) {
    const along = streak.vertical ? height : width;
    const across = streak.vertical ? width : height;
    const travel = along + streak.length;
    const distance = streak.phase * travel + streak.speed * seconds;
    const run = Math.floor(distance / travel);
    const progress = distance - run * travel;
    // Lanes snap to the grid, so the light runs along the structure.
    const lanes = Math.max(1, Math.floor(across / GRID_STEP));
    const lane = Math.min(lanes - 1, Math.floor(laneFraction(streak.seed, run) * lanes));
    const cross = lane * GRID_STEP + GRID_STEP / 2;
    const head = streak.forward ? progress : along - progress;
    const tail = streak.forward ? head - streak.length : head + streak.length;
    const [hx, hy] = streak.vertical ? [cross, head] : [head, cross];
    const [tx, ty] = streak.vertical ? [cross, tail] : [tail, cross];
    const alpha = streak.alpha * intensity;
    const beam = context.createLinearGradient(tx, ty, hx, hy);
    beam.addColorStop(0, 'rgba(0,0,0,0)');
    beam.addColorStop(1, withAlpha(palette[streak.tone], alpha));
    context.strokeStyle = beam;
    // A wide, faint pass for the bloom, then the beam, then a hot head.
    context.globalAlpha = 0.18;
    context.lineWidth = streak.width * 5;
    context.beginPath();
    context.moveTo(tx, ty);
    context.lineTo(hx, hy);
    context.stroke();
    context.globalAlpha = 1;
    context.lineWidth = streak.width;
    context.beginPath();
    context.moveTo(tx, ty);
    context.lineTo(hx, hy);
    context.stroke();
    context.fillStyle = withAlpha(palette.glow, alpha * 0.9);
    context.beginPath();
    context.arc(hx, hy, streak.width * 1.4, 0, Math.PI * 2);
    context.fill();
  }
}

/**
 * @param palette the timer's colours; a new one is drawn from the next frame on, the streaks running on where they were.
 * @param intensity 0–1; lower while a session runs, so the light stays behind the work.
 */
export function LaserRain({ palette, intensity = 1 }: { palette: FocusPalette; intensity?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // When the rain started: kept across palette changes, so it does not jump back.
  const startRef = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0;
    let height = 0;
    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (still) drawFrame(context, width, height, STILL_FRAME_SECONDS, palette, intensity);
    };
    resize();
    window.addEventListener('resize', resize);
    let frame = 0;
    let last = 0;
    startRef.current ??= performance.now();
    const start = startRef.current;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < FRAME_MS) return;
      last = now;
      drawFrame(context, width, height, STILL_FRAME_SECONDS + (now - start) / 1000, palette, intensity);
    };
    if (!still) frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
    };
  }, [palette, intensity]);

  return <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full" />;
}
