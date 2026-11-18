import type { ImageMask } from '@contracts/cards.contract';
import { cn } from '@shared/lib/cn';
import { Skeleton } from '@shared/ui';
import { useCardImageUrl } from '../model/card.queries';

export interface CardPhotoProps {
  path: string;
  masks: readonly ImageMask[];
  /** The part this card asks; null shows every part as a plain outline (editing, lists). */
  asked: number | null;
  revealed: boolean;
  className?: string;
}

/**
 * A photo card's picture: every hidden part covered, the asked one marked;
 * revealed, the asked part opens and says what is under it.
 */
export function CardPhoto({ path, masks, asked, revealed, className }: CardPhotoProps) {
  const url = useCardImageUrl(path);
  if (!url.data) {
    return url.isError ? (
      <p className="rounded-lg bg-surface-muted p-4 text-sm text-fg-muted">Fotoğraf açılamadı.</p>
    ) : (
      <Skeleton className={cn('h-64 w-full rounded-lg', className)} />
    );
  }
  return (
    <div className={cn('relative mx-auto w-fit max-w-full overflow-hidden rounded-lg border border-border bg-surface-muted', className)}>
      <img src={url.data} alt="" className="block max-h-[60dvh] max-w-full select-none" draggable={false} />
      {masks.map((mask, index) => {
        const isAsked = asked === index;
        const open = isAsked && revealed;
        return (
          <div
            key={index}
            className={cn(
              'absolute flex items-center justify-center rounded-[3px] text-center text-[11px] font-semibold leading-tight transition-colors',
              asked === null
                ? 'border-2 border-primary bg-primary/15 text-primary'
                : open
                  ? 'border-2 border-success bg-transparent'
                  : isAsked
                    ? 'border-2 border-primary bg-primary text-on-primary'
                    : 'border border-border-strong bg-surface-muted',
            )}
            style={{ left: `${mask.x * 100}%`, top: `${mask.y * 100}%`, width: `${mask.w * 100}%`, height: `${mask.h * 100}%` }}
          >
            {isAsked && !revealed ? '?' : null}
            {open && mask.label ? (
              <span className="absolute top-full left-1/2 mt-1 -translate-x-1/2 rounded-md bg-success px-1.5 py-0.5 whitespace-nowrap text-on-primary shadow-soft">
                {mask.label}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
