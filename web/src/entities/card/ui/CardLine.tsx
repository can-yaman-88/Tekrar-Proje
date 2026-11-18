import { MathText } from '@shared/ui/markdown';

/** A card's question or answer in a list row: run onto one line, its formulas drawn. */
export function CardLine({ children, className }: { children: string; className?: string }) {
  return <MathText className={className}>{children.replace(/\s*\n+\s*/g, ' ')}</MathText>;
}
