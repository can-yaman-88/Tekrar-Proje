import { ChevronRight } from 'lucide-react';
import { Children, createElement, isValidElement, type MouseEvent, type ReactNode, useState } from 'react';
import { calloutIcon } from './notePlugins';

/** The icon that opens a callout's title. */
export function CalloutIcon({ id }: { id: unknown }) {
  return createElement(calloutIcon(id), { className: 'callout-icon', 'aria-hidden': true });
}

/** Folds the section the button sits in, or opens it. Kept on the page itself, so editing the note does not undo it. */
function toggleSection(event: MouseEvent<HTMLButtonElement>): void {
  const button = event.currentTarget;
  const section = button.closest('section');
  if (!section) return;
  const folded = !section.hasAttribute('data-folded');
  section.toggleAttribute('data-folded', folded);
  button.setAttribute('aria-expanded', String(!folded));
}

/** A section whose heading has a fold button in the margin. */
export function FoldSection({ children }: { children?: ReactNode }) {
  const items = Children.toArray(children);
  const at = items.findIndex((item) => isValidElement(item));
  if (at < 0) return <section className="md-section">{children}</section>;
  return (
    <section className="md-section">
      <div className="md-section-head">
        <button type="button" className="md-fold" onClick={toggleSection} aria-expanded="true" aria-label="Bölümü katla ya da aç">
          <ChevronRight className="size-4" aria-hidden />
        </button>
        {items[at]}
      </div>
      <div className="md-section-body">{items.slice(at + 1)}</div>
    </section>
  );
}

/**
 * A blank of the note ({{gizli}}): what it hides is blurred until tapped, then
 * shown — tapped again, hidden. "Boşlukları göster" on the page opens them all.
 */
export function ClozeBlank({ children }: { children?: ReactNode }) {
  const [shown, setShown] = useState(false);
  return (
    <button
      type="button"
      className="note-cloze"
      data-shown={shown || undefined}
      aria-pressed={shown}
      aria-label={shown ? 'Cevabı gizle' : 'Cevabı göster'}
      onClick={(event) => {
        event.stopPropagation();
        setShown((value) => !value);
      }}
    >
      <span className="note-cloze-text">{children}</span>
    </button>
  );
}
