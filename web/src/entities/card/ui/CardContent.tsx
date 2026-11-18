import { renderCloze } from '@domain/cloze';
import { cn } from '@shared/lib/cn';
import { Markdown, MathText } from '@shared/ui/markdown';
import { NotebookPen } from 'lucide-react';
import type { Card } from '../domain/card';
import { CardPhoto } from './CardPhoto';

export interface CardContentProps {
  card: Card;
  /** The answer shown under the question. */
  revealed: boolean;
  /** Smaller type: lists, drafts, the assistant's card. */
  compact?: boolean;
}

/** A card as it is studied: the question, and once revealed its answer. */
export function CardContent({ card, revealed, compact = false }: CardContentProps) {
  const extra = revealed && card.extra ? (
    <Markdown compact className={cn('mt-3 border-l-2 border-border-strong pl-3 text-fg-muted', compact ? 'text-xs' : 'text-sm')}>
      {card.extra}
    </Markdown>
  ) : null;
  // The student's own sentence, behind the card: what they once got wrong.
  const note =
    revealed && card.studentNote && card.kind !== 'mistake' ? (
      <p className={cn('mt-3 rounded-lg bg-warning-muted/60 px-3 py-2 text-fg', compact ? 'text-xs' : 'text-sm')}>
        <NotebookPen className="mr-1.5 inline size-3.5 text-warning" aria-hidden />
        <span className="font-medium">Senin notun:</span> “<MathText>{card.studentNote}</MathText>”
      </p>
    ) : null;

  if (card.kind === 'cloze') {
    return (
      <div>
        {/* The blank a gap on the front, the answer marked once turned. */}
        <Markdown
          compact={compact}
          className={cn(
            revealed
              ? '[&_strong]:rounded [&_strong]:bg-warning-muted [&_strong]:px-1 [&_strong]:text-fg'
              : '[&_strong]:rounded [&_strong]:border-b-2 [&_strong]:border-dashed [&_strong]:border-primary [&_strong]:px-2 [&_strong]:font-normal [&_strong]:text-primary',
          )}
        >
          {renderCloze(card.front, card.clozeIndex ?? 1, revealed, { markBlank: true })}
        </Markdown>
        {revealed && card.back ? <Markdown compact className="mt-2 text-fg-muted">{card.back}</Markdown> : null}
        {extra}
        {note}
      </div>
    );
  }

  if (card.kind === 'image' && card.imagePath && card.imageMasks) {
    return (
      <div className="space-y-3">
        {card.front ? (
          <p className={cn('font-medium text-fg', compact ? 'text-sm' : 'text-base')}>
            <MathText>{card.front}</MathText>
          </p>
        ) : null}
        <CardPhoto path={card.imagePath} masks={card.imageMasks} asked={card.maskIndex} revealed={revealed} className={compact ? 'max-h-40' : undefined} />
        {extra}
      </div>
    );
  }

  if (card.kind === 'mistake') {
    return (
      <div>
        <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-warning-muted px-2 py-0.5 text-xs font-medium text-warning">
          <NotebookPen className="size-3.5" aria-hidden />
          Hata defterinden
        </p>
        <blockquote className={cn('border-l-2 border-warning pl-3 text-fg', compact ? 'text-sm' : 'text-base')}>
          “<MathText>{card.front}</MathText>”
        </blockquote>
        {!compact ? <p className="mt-3 text-sm text-fg-muted">Bunu bir daha yapmamak için ne bilmen gerekiyor? Önce kendin söyle.</p> : null}
        {revealed ? (
          <div className="mt-4 border-t border-border pt-3">
            {card.back ? (
              <Markdown compact={compact}>{card.back}</Markdown>
            ) : (
              <p className="text-sm text-fg-muted">Bu kartın cevabı boş: doğrusunu kendin söyledin mi? Kartı düzenleyip notunu ekleyebilirsin.</p>
            )}
            {extra}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      <Markdown compact={compact}>{card.front}</Markdown>
      {revealed ? (
        <div className="mt-4 border-t border-border pt-3">
          <Markdown compact={compact}>{card.back}</Markdown>
          {extra}
          {note}
        </div>
      ) : null}
    </div>
  );
}
