import type { ImageMask } from '@contracts/cards.contract';
import { cn } from '@shared/lib/cn';
import { IconButton } from '@shared/ui';
import { Trash2 } from 'lucide-react';
import { type PointerEvent, useRef, useState } from 'react';

export interface MaskEditorProps {
  /** The picture's address: a local preview while it is being made, a signed one when it is edited. */
  src: string;
  masks: ImageMask[];
  onChange: (masks: ImageMask[]) => void;
  /** Editing a card made earlier: names can change, the parts cannot (each is a card with its own schedule). */
  fixed?: boolean;
}

const MIN_SIZE = 0.01;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Hide parts of a photo: drag a box over each thing to remember — a label on
 * a diagram, a step of a derivation — and name it if you like. Each box is a
 * card that asks it while the others stay covered.
 */
export function MaskEditor({ src, masks, onChange, fixed = false }: MaskEditorProps) {
  const surface = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<{ x0: number; y0: number; x: number; y: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  const pointAt = (event: PointerEvent): { x: number; y: number } => {
    const box = surface.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 1, height: 1 };
    return { x: clamp01((event.clientX - box.left) / box.width), y: clamp01((event.clientY - box.top) / box.height) };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (fixed || event.button !== 0 || (event.target as HTMLElement).dataset.mask !== undefined) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointAt(event);
    setDraft({ x0: point.x, y0: point.y, x: point.x, y: point.y });
    setSelected(null);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draft) return;
    const point = pointAt(event);
    setDraft({ ...draft, x: point.x, y: point.y });
  };
  const onPointerUp = () => {
    if (!draft) return;
    const rect = { x: Math.min(draft.x0, draft.x), y: Math.min(draft.y0, draft.y), w: Math.abs(draft.x - draft.x0), h: Math.abs(draft.y - draft.y0) };
    setDraft(null);
    if (rect.w < MIN_SIZE || rect.h < MIN_SIZE || masks.length >= 50) return;
    onChange([...masks, { ...rect, label: '' }]);
    setSelected(masks.length);
  };

  const box = draft
    ? { x: Math.min(draft.x0, draft.x), y: Math.min(draft.y0, draft.y), w: Math.abs(draft.x - draft.x0), h: Math.abs(draft.y - draft.y0) }
    : null;

  return (
    <div className="space-y-3">
      <div className="relative mx-auto w-fit max-w-full overflow-hidden rounded-lg border border-border bg-surface-muted">
        <img src={src} alt="" className="block max-h-[52dvh] max-w-full select-none" draggable={false} />
        <div
          ref={surface}
          role="application"
          aria-label="Fotoğrafta kapatılacak yerleri sürükleyerek çiz"
          className={cn('absolute inset-0 touch-none', fixed ? 'cursor-default' : 'cursor-crosshair')}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => setDraft(null)}
        >
          {masks.map((mask, index) => (
            <button
              key={index}
              type="button"
              data-mask=""
              onClick={() => setSelected(index)}
              className={cn(
                'absolute flex items-center justify-center rounded-[3px] border-2 text-xs font-bold',
                selected === index ? 'border-primary bg-primary/70 text-on-primary' : 'border-primary bg-primary/35 text-on-primary',
              )}
              style={{ left: `${mask.x * 100}%`, top: `${mask.y * 100}%`, width: `${mask.w * 100}%`, height: `${mask.h * 100}%` }}
              aria-label={`${index + 1}. kapalı yer${mask.label ? `: ${mask.label}` : ''}`}
            >
              {index + 1}
            </button>
          ))}
          {box ? (
            <div
              className="pointer-events-none absolute rounded-[3px] border-2 border-dashed border-primary bg-primary/20"
              style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
            />
          ) : null}
        </div>
      </div>
      {masks.length === 0 ? (
        <p className="text-center text-sm text-fg-muted">Hatırlamak istediğin her yerin üstüne sürükleyerek bir kutu çiz.</p>
      ) : (
        <ol className="space-y-1.5">
          {masks.map((mask, index) => (
            <li key={index} className={cn('flex items-center gap-2 rounded-lg px-2 py-1', selected === index && 'bg-primary-muted')}>
              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-bold text-on-primary">{index + 1}</span>
              <input
                value={mask.label}
                onChange={(event) => onChange(masks.map((item, i) => (i === index ? { ...item, label: event.target.value.slice(0, 200) } : item)))}
                onFocus={() => setSelected(index)}
                placeholder="Altında ne var? (cevapta gösterilir)"
                aria-label={`${index + 1}. yerin adı`}
                className="h-9 min-w-0 flex-1 rounded-md border border-border bg-surface px-2.5 text-sm text-fg focus-visible:border-primary focus-visible:outline-none"
              />
              {!fixed ? (
                <IconButton
                  icon={Trash2}
                  size="sm"
                  label={`${index + 1}. yeri kaldır`}
                  onClick={() => {
                    onChange(masks.filter((_mask, i) => i !== index));
                    setSelected(null);
                  }}
                />
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
