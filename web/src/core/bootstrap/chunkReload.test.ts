import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const reload = vi.fn();
const listeners: EventListenerOrEventListenerObject[] = [];

/** A fresh module per test, as on a new page load. */
async function loadChunkReload() {
  vi.resetModules();
  return import('./chunkReload');
}

function firePreloadError(): Event {
  const event = new Event('vite:preloadError', { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

describe('installChunkReload', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    reload.mockReset();
    vi.stubGlobal('location', { ...window.location, reload });
    // Each test's page gets its own listener; the last test's must not answer.
    const add = window.addEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
      if (type === 'vite:preloadError' && listener) listeners.push(listener);
      add(type, listener, options);
    });
  });

  afterEach(() => {
    for (const listener of listeners.splice(0)) window.removeEventListener('vite:preloadError', listener);
    vi.unstubAllGlobals();
  });

  it('reloads once and keeps later chunk errors of the same page quiet', async () => {
    const { installChunkReload } = await loadChunkReload();
    installChunkReload();

    expect(firePreloadError().defaultPrevented).toBe(true);
    expect(firePreloadError().defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('lets the error through when a reload just happened', async () => {
    window.sessionStorage.setItem('tekrar.chunk-reload-at', String(Date.now()));
    const { installChunkReload } = await loadChunkReload();
    installChunkReload();

    expect(firePreloadError().defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('lazyPage', () => {
  const Page = () => null;

  it('hands the named page to the route', async () => {
    const { lazyPage } = await loadChunkReload();
    await expect(lazyPage(() => Promise.resolve({ Page }), 'Page')()).resolves.toEqual({ Component: Page });
  });

  it('keeps loading when Vite returns nothing while the tab reloads', async () => {
    const { lazyPage } = await loadChunkReload();
    const loaded = lazyPage<'Page'>(() => Promise.resolve(undefined), 'Page')();
    const settled = await Promise.race([
      loaded.then(() => 'settled', () => 'settled'),
      new Promise((resolve) => setTimeout(() => resolve('pending'), 20)),
    ]);
    expect(settled).toBe('pending');
  });
});
