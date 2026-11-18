import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { cn } from '../../lib/cn';

export interface StepOption<T extends string> {
  value: T;
  label: string;
}

export interface StepSliderProps<T extends string> {
  /** Names the slider for screen readers. */
  label: string;
  /** Lowest first. */
  steps: readonly StepOption<T>[];
  value: T;
  /** Called once the knob is let go (or a key moves it), not on every pixel of a drag. */
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Words under the two ends ("Hızlı" … "Derin") when there are too many steps to name each. */
  ends?: readonly [string, string];
  className?: string;
}

/** With more steps than this, the labels would crowd: only the ends are named. */
const MAX_NAMED_STEPS = 5;

const percentOf = (index: number, count: number) => (count <= 1 ? 50 : (index / (count - 1)) * 100);

/**
 * A slider that snaps to a few named steps — the "how hard should it think"
 * control of chat apps. Drag the knob, click anywhere on the track, or use
 * the arrow keys; the choice is given once, when the knob settles.
 */
export function StepSlider<T extends string>({ label, steps, value, onChange, disabled = false, ends, className }: StepSliderProps<T>) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const count = steps.length;
  const valueIndex = Math.max(0, steps.findIndex((step) => step.value === value));
  const index = dragIndex ?? valueIndex;
  const current = steps[index];
  const named = count <= MAX_NAMED_STEPS;

  const indexAt = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || count <= 1) return 0;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.round(ratio * (count - 1));
  };

  const commit = (next: number) => {
    const step = steps[next];
    if (step && step.value !== value) onChange(step.value);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragIndex(indexAt(event.clientX));
    thumbRef.current?.focus();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragIndex === null) return;
    setDragIndex(indexAt(event.clientX));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragIndex === null) return;
    const next = indexAt(event.clientX);
    setDragIndex(null);
    commit(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const moves: Record<string, number> = {
      ArrowLeft: index - 1,
      ArrowDown: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      Home: 0,
      End: count - 1,
    };
    const target = moves[event.key];
    if (target === undefined) return;
    event.preventDefault();
    commit(Math.min(count - 1, Math.max(0, target)));
  };

  const at = percentOf(index, count);
  return (
    <div className={cn('select-none', disabled && 'opacity-60', className)}>
      <div className="px-2.5">
        <div
          ref={trackRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => setDragIndex(null)}
          className={cn('relative h-6 touch-none', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}
        >
          <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-border" aria-hidden />
          <div
            className={cn('absolute top-1/2 left-0 h-1.5 -translate-y-1/2 rounded-full bg-primary', dragIndex === null && 'transition-[width] duration-150')}
            style={{ width: `${at}%` }}
            aria-hidden
          />
          {steps.map((step, stop) => (
            <span
              key={step.value}
              aria-hidden
              className={cn(
                'absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full',
                stop <= index ? 'bg-on-primary/90' : 'bg-border-strong',
                stop === index && 'opacity-0',
              )}
              style={{ left: `${percentOf(stop, count)}%` }}
            />
          ))}
          <div
            ref={thumbRef}
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={Math.max(0, count - 1)}
            aria-valuenow={index}
            aria-valuetext={current?.label}
            aria-disabled={disabled || undefined}
            onKeyDown={onKeyDown}
            className={cn(
              'absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary bg-surface shadow-soft',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
              dragIndex === null ? 'transition-[left] duration-150' : 'scale-110',
            )}
            style={{ left: `${at}%` }}
          />
        </div>
      </div>
      {named ? (
        <div className="relative mt-1 h-4 text-[11px]">
          {steps.map((step, stop) => (
            <button
              key={step.value}
              type="button"
              tabIndex={-1}
              disabled={disabled}
              onClick={() => commit(stop)}
              className={cn(
                'absolute top-0 whitespace-nowrap transition-colors',
                stop === 0 ? 'left-0' : stop === count - 1 ? 'right-0' : '-translate-x-1/2',
                stop === index ? 'font-semibold text-fg' : 'text-fg-subtle hover:text-fg-muted',
              )}
              // Middle labels sit under their stop; the ends stay inside the box.
              style={stop === 0 || stop === count - 1 ? undefined : { left: `calc(0.625rem + (100% - 1.25rem) * ${percentOf(stop, count) / 100})` }}
            >
              {step.label}
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-1 flex justify-between text-[11px] text-fg-subtle">
          <span>{ends?.[0] ?? steps[0]?.label}</span>
          <span>{ends?.[1] ?? steps.at(-1)?.label}</span>
        </div>
      )}
    </div>
  );
}
