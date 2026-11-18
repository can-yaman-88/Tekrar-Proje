import type { CSSProperties } from 'react';

/**
 * A project's colour as the page paints it. The colours are neon-bright, so on
 * the classic light ground they are taken toward black (`--project-shade` in
 * index.css) and a dot or bar still shows on white; on dark grounds they stay
 * as they are. No colour of its own: the page's accent.
 */
export function projectInk(color: string | null): string {
  return color ? `color-mix(in oklab, ${color}, black var(--project-shade, 0%))` : 'var(--neon)';
}

/** The colour as `--project`, for classes such as `bg-[var(--project)]` and the neon-only glow. */
export function projectVars(color: string | null): CSSProperties {
  return { '--project': projectInk(color) } as CSSProperties;
}
