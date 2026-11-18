import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// The theme's colour names (index.css) are told to tailwind-merge, so `text-fg`
// is known as a colour and never confused with a size like `text-sm`.
const merge = extendTailwindMerge({
  extend: {
    theme: {
      color: [
        'background',
        'surface',
        'surface-muted',
        'surface-hover',
        'border',
        'border-strong',
        'fg',
        'fg-muted',
        'fg-subtle',
        'primary',
        'primary-hover',
        'primary-muted',
        'on-primary',
        'success',
        'success-muted',
        'warning',
        'warning-muted',
        'danger',
        'danger-hover',
        'danger-muted',
        'skeleton',
        'overlay',
      ],
    },
  },
});

/** Joins class names; a later Tailwind utility wins over an earlier one of the same kind. */
export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
