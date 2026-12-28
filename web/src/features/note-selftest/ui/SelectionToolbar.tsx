import { useModuleOpen } from '@entities/profile';
import { BookMarked, Layers } from 'lucide-react';
import { type RefObject, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export interface SelectionToolbarProps {
  /** The reading view: only a selection made inside it shows the bar. */
  container: RefObject<HTMLElement | null>;
  onCard: (text: string) => void;
  onMistake: (text: string) => void;
}

interface Shown {
  text: string;
  top: number;
  left: number;
}

/**
 * Text selected in a note's reading view gets a small bar above it: "Karta
 * çevir" and "Hata defterine gönder". The bar follows the selection and goes
 * when it is gone. A closed part has no button here; with both closed there is no bar.
 */
export function SelectionToolbar({ container, onCard, onMistake }: SelectionToolbarProps) {
  const cardsOpen = useModuleOpen('cards');
  const bookOpen = useModuleOpen('notebook');
  const [shown, setShown] = useState<Shown | null>(null);

  useEffect(() => {
    const read = () => {
      const selection = document.getSelection();
      const box = container.current;
      if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !box) {
        setShown(null);
        return;
      }
      const range = selection.getRangeAt(0);
      if (!box.contains(range.commonAncestorContainer)) {
        setShown(null);
        return;
      }
      const text = selection.toString().replace(/\s+/g, ' ').trim();
      if (text.length < 2) {
        setShown(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      setShown({ text, top: Math.max(8, rect.top - 44), left: Math.min(window.innerWidth - 260, Math.max(8, rect.left + rect.width / 2 - 120)) });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(read, 120);
    };
    document.addEventListener('selectionchange', later);
    window.addEventListener('scroll', later, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', later);
      window.removeEventListener('scroll', later, true);
    };
  }, [container]);

  if (!shown || (!cardsOpen && !bookOpen)) return null;
  return createPortal(
    <div
      role="toolbar"
      aria-label="Seçili metin"
      className="fixed z-50 flex items-center gap-0.5 rounded-xl border border-border bg-surface p-1 shadow-lg"
      style={{ top: shown.top, left: shown.left }}
      // Pressing a button must not drop the selection before it is read.
      onMouseDown={(event) => event.preventDefault()}
    >
      {cardsOpen ? (
        <button type="button" onClick={() => onCard(shown.text)} className="inline-flex h-8 items-center gap-2 rounded-lg px-3 text-xs font-medium text-fg hover:bg-surface-hover">
          <Layers className="size-3.5 text-fg-muted" aria-hidden /> Karta çevir
        </button>
      ) : null}
      {bookOpen ? (
        <button type="button" onClick={() => onMistake(shown.text)} className="inline-flex h-8 items-center gap-2 rounded-lg px-3 text-xs font-medium text-fg hover:bg-surface-hover">
          <BookMarked className="size-3.5 text-warning" aria-hidden /> Hata defterine gönder
        </button>
      ) : null}
    </div>,
    document.body,
  );
}
