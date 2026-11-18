import { foldNoteText } from '@entities/note';

const words = (text: string): string => foldNoteText(text).replace(/\s+/g, ' ').trim();

/** A heading as the page shows it, formulas left out (KaTeX writes each one twice). */
function shownText(element: HTMLElement): string {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.katex, button').forEach((node) => node.remove());
  return words(copy.textContent ?? '');
}

/** A heading as the text writes it: marks and formulas left out. */
function writtenText(markdown: string): string {
  return words(markdown.replace(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g, ' ').replace(/[*_`~]|\[([^\]]*)\]\([^)]*\)/g, '$1'));
}

/**
 * Scrolls a note's reading view to a heading — found by its words, else by
 * its place among the headings (`index`) — and opens the sections that fold
 * it away. False when there is no such heading.
 */
export function scrollToHeading(container: HTMLElement | null, heading: string, index: number | null = null): boolean {
  if (!container) return false;
  const headings = [...container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
  const wanted = writtenText(heading);
  const found = headings.find((element) => shownText(element) === wanted) ?? (index === null ? undefined : headings[index]);
  if (!found) return false;
  for (let section = found.closest('section'); section; section = section.parentElement?.closest('section') ?? null) {
    section.removeAttribute('data-folded');
    section.querySelector(':scope > .md-section-head .md-fold')?.setAttribute('aria-expanded', 'true');
  }
  found.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return true;
}
