import { cn } from '@shared/lib/cn';
import { ArrowLeft, Check, Expand, ListChecks, LoaderCircle, Minimize2, Moon, Play, Shrink, Square, Sun, Trash2, X } from 'lucide-react';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EstimateModel, TimerTarget } from '../model/task-timer.model';
import { useFocusPalette, withAlpha } from './focusPalette';
import { LaserRain } from './LaserRain';

export interface TimerFullscreenProps {
  elapsedLabel: string;
  /** The task, and where it sits: "Termodinamik › Carnot Çevrimi". */
  title: string;
  context: string;
  /** Kokpit's focus note for this session, once it came; shown under the title. */
  focusNote?: string | null;
  /** The step of a group task the clock runs for; null for the task itself. */
  step?: string | null;
  /** What the clock can be switched to: the task and its steps. Fewer than two, and there is no switching. */
  steps?: readonly TimerTarget[];
  currentStep?: string;
  /** Switches the clock to another step: the time so far is saved on the one before. */
  onSwitchStep?: (id: string) => void;
  estimate: EstimateModel | null;
  /** The stopwatch is being started or stopped. */
  busy: boolean;
  onStop: () => void;
  onDiscard: () => void;
  onClose: () => void;
}

/** Keeps the screen awake while the clock is on it, where the browser allows. */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = () => {
      navigator.wakeLock
        .request('screen')
        .then((sentinel) => {
          if (cancelled) void sentinel.release();
          else lock = sentinel;
        })
        .catch(() => undefined);
    };
    // A hidden tab loses its lock; it is asked for again when the tab comes back.
    const onVisible = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}

function MenuButton({ children, icon: Icon, onClick, danger = false }: { children: ReactNode; icon: typeof Square; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      // The colours come from the palette, set on the full screen as --fx-* (see TimerFullscreen).
      className={cn(
        'flex h-13 w-72 items-center justify-center gap-2.5 rounded-lg border bg-[var(--fx-shade)] font-mono text-[15px] font-bold tracking-[0.12em] uppercase transition-colors',
        danger
          ? 'border-[var(--fx-dim)]/70 text-[var(--fx-dim)] hover:border-[var(--fx-danger)] hover:text-[var(--fx-danger)]'
          : 'border-[var(--fx-neon)] text-[var(--fx-neon)] hover:bg-[var(--fx-neon)]/10',
      )}
    >
      <Icon className="size-[18px]" aria-hidden />
      {children}
    </button>
  );
}

/**
 * The stopwatch, full screen — Focus Timer's look on the web: deep navy, the
 * laser rain behind, and digits that glow like a lit tube and fill the
 * screen; all green under the neon skin. It sits on a portal, outside the
 * page's CSS, so its colours come from the theme store (useFocusPalette) and
 * change with the skin while it is open. A click anywhere opens the quick
 * menu; Escape leaves.
 */
export function TimerFullscreen({
  elapsedLabel,
  title,
  context,
  focusNote = null,
  step = null,
  steps = [],
  currentStep,
  onSwitchStep,
  estimate,
  busy,
  onStop,
  onDiscard,
  onClose,
}: TimerFullscreenProps) {
  const palette = useFocusPalette();
  const rootRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // The menu's second page: the steps to switch the clock to.
  const [picking, setPicking] = useState(false);
  const canSwitch = onSwitchStep !== undefined && steps.length > 1;
  const [digitsOnly, setDigitsOnly] = useState(false);
  const [keepAwake, setKeepAwake] = useState(true);
  const [browserFullscreen, setBrowserFullscreen] = useState(false);
  const entered = useRef(false);
  useWakeLock(keepAwake);

  const close = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onClose();
  }, [onClose]);

  // The browser's own full screen, where it is allowed; the overlay covers the window either way.
  useEffect(() => {
    const root = document.documentElement;
    if (root.requestFullscreen && !document.fullscreenElement) {
      root
        .requestFullscreen({ navigationUI: 'hide' })
        .then(() => {
          entered.current = true;
          setBrowserFullscreen(true);
        })
        .catch(() => undefined);
    }
    const onChange = () => {
      // The browser left full screen (its own Escape): the clock stays, in the window; Escape again closes it.
      if (!document.fullscreenElement && entered.current) {
        entered.current = false;
        setBrowserFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    rootRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (picking) setPicking(false);
        else if (menuOpen) setMenuOpen(false);
        else close();
      } else if (event.key === ' ' || event.key === 'Enter') {
        // A key on a focused menu button is that button's.
        if (event.target instanceof HTMLButtonElement) return;
        event.preventDefault();
        setPicking(false);
        setMenuOpen((open) => !open);
      } else if (event.key.toLowerCase() === 'r') {
        setDigitsOnly((value) => !value);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, menuOpen, picking]);

  const chars = Math.max(4, elapsedLabel.length);
  // Monospace digits are ~0.6 em wide: the string spans ~92 % of the width, capped by the height.
  const fontSize = `min(${(92 / (chars * 0.6)).toFixed(2)}vw, ${digitsOnly ? 62 : 40}vh)`;

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Tam ekran zamanlayıcı"
      tabIndex={-1}
      onClick={() => {
        setPicking(false);
        setMenuOpen((open) => !open);
      }}
      className="fixed inset-0 z-[90] cursor-default overflow-hidden outline-none select-none"
      style={
        {
          backgroundColor: palette.void,
          '--fx-neon': palette.neon,
          '--fx-dim': palette.neonDim,
          '--fx-danger': palette.danger,
          '--fx-shade': withAlpha(palette.void, 0.72),
        } as CSSProperties
      }
    >
      <LaserRain palette={palette} intensity={0.55} />

      {!digitsOnly ? (
        <div className="pointer-events-none absolute inset-x-0 top-8 flex flex-col items-center gap-1.5 px-6 text-center font-mono">
          <p className="text-sm tracking-[0.35em] uppercase" style={{ color: palette.neonDim }}>
            Odak · {busy ? 'kaydediliyor' : 'çalışıyor'}
          </p>
          <p className="max-w-3xl truncate text-base" style={{ color: palette.neon }}>
            {title}
          </p>
          {step ? (
            <p className="max-w-3xl truncate text-sm tracking-[0.12em] uppercase" style={{ color: palette.neon }}>
              Adım · {step}
            </p>
          ) : null}
          <p className="max-w-3xl truncate text-[13px]" style={{ color: palette.neonDim }}>
            {context}
          </p>
          {focusNote ? (
            <p className="mt-2 max-w-2xl text-[13px] leading-snug" style={{ color: palette.neon }}>
              <span className="mr-1.5 tracking-[0.2em] uppercase" style={{ color: palette.neonDim }}>
                Kokpit notu ·
              </span>
              {focusNote}
            </p>
          ) : null}
        </div>
      ) : null}

      {!menuOpen ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span
            role="timer"
            aria-live="off"
            aria-label={`Geçen süre ${elapsedLabel}`}
            className="font-mono leading-none font-semibold tabular-nums"
            style={{
              fontSize,
              color: palette.neon,
              letterSpacing: '-0.02em',
              textShadow: `0 0 0.05em ${palette.glow}, 0 0 0.25em ${withAlpha(palette.neon, 0.55)}, 0 0 0.6em ${withAlpha(palette.neon, 0.22)}`,
            }}
          >
            {elapsedLabel}
          </span>
        </div>
      ) : null}

      {!digitsOnly && estimate ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-12 flex flex-col items-center gap-2 px-6">
          <div className="h-1 w-[min(28rem,70vw)] overflow-hidden rounded-full" style={{ backgroundColor: withAlpha(palette.line, 0.55) }}>
            <div
              className="h-full rounded-full transition-[width] duration-700"
              style={{
                width: `${Math.round(estimate.ratio * 100)}%`,
                backgroundColor: estimate.isOver ? palette.warn : palette.neon,
                boxShadow: `0 0 12px ${estimate.isOver ? palette.warn : palette.neon}`,
              }}
            />
          </div>
          <p className="text-center font-mono text-xs" style={{ color: palette.neonDim }}>
            {estimate.label}
          </p>
        </div>
      ) : null}

      {!digitsOnly && !menuOpen ? (
        <p className="pointer-events-none absolute bottom-4 left-5 font-mono text-[11px] tracking-[0.2em] uppercase" style={{ color: withAlpha(palette.neonDim, 0.65) }}>
          Menü: tıkla · Çık: Esc
        </p>
      ) : null}

      {menuOpen && picking ? (
        <div className="absolute inset-0 flex items-center justify-center" style={{ backgroundColor: withAlpha(palette.void, 0.82) }}>
          <div className="flex max-h-[85vh] flex-col items-center gap-3 overflow-y-auto p-8">
            <p className="pb-1 font-mono text-xs tracking-[0.3em] uppercase" style={{ color: palette.neonDim }}>
              Sayaç hangi adım için?
            </p>
            {steps.map((target) => (
              <MenuButton
                key={target.id}
                icon={target.id === currentStep ? Check : Play}
                onClick={() => {
                  setPicking(false);
                  setMenuOpen(false);
                  if (target.id !== currentStep) onSwitchStep?.(target.id);
                }}
              >
                <span className="min-w-0 truncate normal-case">
                  {target.title}
                  {target.isDone ? ' ✓' : ''}
                </span>
              </MenuButton>
            ))}
            <MenuButton icon={ArrowLeft} onClick={() => setPicking(false)}>
              Geri
            </MenuButton>
          </div>
        </div>
      ) : menuOpen ? (
        <div className="absolute inset-0 flex items-center justify-center" style={{ backgroundColor: withAlpha(palette.void, 0.82) }}>
          <div className="flex flex-col items-center gap-3 p-8">
            <MenuButton icon={busy ? LoaderCircle : Square} onClick={onStop}>
              Bitir ve kaydet
            </MenuButton>
            {canSwitch ? (
              <MenuButton icon={ListChecks} onClick={() => setPicking(true)}>
                Adım değiştir
              </MenuButton>
            ) : null}
            <MenuButton icon={digitsOnly ? Expand : Minimize2} onClick={() => setDigitsOnly((value) => !value)}>
              {digitsOnly ? 'Ayrıntıları göster' : 'Yalnızca rakamlar'}
            </MenuButton>
            <MenuButton icon={keepAwake ? Sun : Moon} onClick={() => setKeepAwake((value) => !value)}>
              {keepAwake ? 'Ekran açık kalır' : 'Ekran kararabilir'}
            </MenuButton>
            <MenuButton icon={browserFullscreen ? Shrink : X} onClick={close}>
              {browserFullscreen ? 'Tam ekrandan çık' : 'Kapat'}
            </MenuButton>
            <MenuButton icon={Trash2} danger onClick={onDiscard}>
              Vazgeç (kaydetme)
            </MenuButton>
          </div>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
