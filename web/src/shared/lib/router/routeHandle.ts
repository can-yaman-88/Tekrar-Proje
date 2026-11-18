import { useMatches } from 'react-router';

/** What a route declares about itself in its `handle`. */
export interface RouteHandle {
  /** Shown in the top bar and the browser tab. */
  title: string;
}

const isRouteHandle = (handle: unknown): handle is RouteHandle =>
  typeof handle === 'object' && handle !== null && typeof (handle as { title?: unknown }).title === 'string';

/** The deepest matched route's title, or null where no route names itself. */
export function useRouteTitle(): string | null {
  const matches = useMatches();
  for (let i = matches.length - 1; i >= 0; i--) {
    const handle = matches[i]?.handle;
    if (isRouteHandle(handle)) return handle.title;
  }
  return null;
}
