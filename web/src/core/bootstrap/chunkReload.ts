import type { ComponentType } from 'react';

/** A reload this recent already tried; a second would only loop. */
const RELOAD_GUARD_KEY = 'tekrar.chunk-reload-at';
const RELOAD_GUARD_MS = 30_000;

let installed = false;
let reloading = false;

/**
 * After a deploy, a tab opened before it asks for code chunks that no longer
 * exist. Vite reports that as `vite:preloadError`; a reload brings the tab onto
 * the new build. Once: if the reload does not help, the error is let through
 * to the route error screen.
 *
 * Cancelling the event makes Vite resolve that `import()` with `undefined`
 * instead of rejecting it, so page chunks are loaded with `lazyPage`, which
 * waits for the reload rather than reading from nothing.
 */
export function installChunkReload(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('vite:preloadError', (event) => {
    // A reload is already on its way; other chunks failing meanwhile are the same cause.
    if (reloading) {
      event.preventDefault();
      return;
    }
    try {
      const last = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) ?? 0);
      if (Date.now() - last < RELOAD_GUARD_MS) return;
      window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    } catch {
      return;
    }
    reloading = true;
    event.preventDefault();
    window.location.reload();
  });
}

/** Never settles: the tab is about to reload. */
const untilReload = new Promise<never>(() => undefined);

/**
 * A route's `lazy` for a page chunk: `lazyPage(() => import('@pages/x'), 'XPage')`.
 * When the chunk is gone and the tab is reloading (see `installChunkReload`),
 * the route keeps loading until the reload lands instead of failing.
 */
export function lazyPage<Name extends string>(
  load: () => Promise<Record<NoInfer<Name>, ComponentType> | undefined>,
  name: Name,
): () => Promise<{ Component: ComponentType }> {
  return async () => {
    const module = await load();
    if (module === undefined) return untilReload;
    return { Component: module[name] };
  };
}
