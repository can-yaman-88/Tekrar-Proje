import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

const WIDTHS = {
  narrow: 'max-w-3xl',
  default: 'max-w-5xl',
  wide: 'max-w-7xl',
  /** Boards that need every column they can get (the week). */
  full: 'max-w-[112rem]',
} as const;

export interface PageProps {
  title: string;
  description?: ReactNode;
  /** Buttons on the right of the heading. */
  actions?: ReactNode;
  width?: keyof typeof WIDTHS;
  children: ReactNode;
}

/** A screen's frame inside the app shell: a heading, then the content, at a readable width. */
export function Page({ title, description, actions, width = 'default', children }: PageProps) {
  return (
    <div className={cn('mx-auto w-full px-4 py-6 sm:px-6 lg:px-10 lg:py-8', WIDTHS[width])}>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
          {description ? <p className="text-sm text-fg-muted">{description}</p> : null}
        </div>
        {/* On its own line when it does not fit beside the title; on a phone the buttons wrap too. */}
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}
