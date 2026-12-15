import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyTheme,
  createThemeStore,
  SKIN_KEY,
  THEME_KEY,
  useThemeStore,
  watchStoredTheme,
  watchSystemScheme,
  type ThemePreference,
} from './theme.store';
import { useApplyTheme } from './useApplyTheme';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The operating system's light/dark switch, under the test's hand. */
function fakeSystem(dark: boolean) {
  const listeners = new Set<() => void>();
  const media = {
    get matches() {
      return dark;
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal('matchMedia', () => media);
  return {
    switchTo(next: 'light' | 'dark') {
      dark = next === 'dark';
      for (const listener of listeners) listener();
    },
  };
}

const html = () => document.documentElement;
const look = () => ({
  dark: html().classList.contains('dark'),
  skin: html().getAttribute('data-skin'),
  colorScheme: html().style.colorScheme,
});

function resetHtml() {
  html().className = '';
  html().removeAttribute('data-skin');
  html().removeAttribute('style');
}

beforeEach(() => {
  localStorage.clear();
  resetHtml();
  fakeSystem(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  useThemeStore.setState({ preference: 'system', skin: 'classic', scheme: 'light' });
});

describe('theme store', () => {
  it('puts .dark and data-skin="neon" on <html> with neon, and takes them off for classic', () => {
    const container = document.createElement('div');
    let root: Root | null = null;
    function Probe() {
      useApplyTheme();
      return null;
    }
    act(() => {
      root = createRoot(container);
      root.render(createElement(Probe));
    });
    expect(look()).toEqual({ dark: false, skin: null, colorScheme: 'light' });

    act(() => useThemeStore.getState().toggleSkin());
    expect(look()).toEqual({ dark: true, skin: 'neon', colorScheme: 'dark' });

    act(() => useThemeStore.getState().toggleSkin());
    expect(look()).toEqual({ dark: false, skin: null, colorScheme: 'light' });

    act(() => useThemeStore.getState().setPreference('dark'));
    expect(look()).toEqual({ dark: true, skin: null, colorScheme: 'dark' });
    act(() => root?.unmount());
  });

  it('saves the skin in its own key and reads it back when the page opens again', () => {
    const first = createThemeStore();
    first.getState().setPreference('light');
    first.getState().setSkin('neon');
    expect(localStorage.getItem(SKIN_KEY)).toBe('"neon"');
    expect(localStorage.getItem(THEME_KEY)).toBe('"light"');

    const reopened = createThemeStore().getState();
    expect(reopened.skin).toBe('neon');
    expect(reopened.preference).toBe('light');
    expect(reopened.scheme).toBe('dark');
  });

  it('brings back the earlier Sistem / Açık / Koyu exactly when neon goes off', () => {
    fakeSystem(true);
    for (const preference of ['system', 'light', 'dark'] satisfies ThemePreference[]) {
      localStorage.clear();
      const store = createThemeStore();
      store.getState().setPreference(preference);
      const before = store.getState().scheme;

      store.getState().setSkin('neon');
      expect(store.getState()).toMatchObject({ skin: 'neon', scheme: 'dark', preference });
      expect(localStorage.getItem(THEME_KEY)).toBe(JSON.stringify(preference));

      // Also across a reload while neon was on.
      const reopened = createThemeStore();
      reopened.getState().setSkin('classic');
      expect(reopened.getState()).toMatchObject({ skin: 'classic', preference, scheme: before });
    }
  });

  it('leaves neon dark when the system switches, while "Sistem" is the preference', () => {
    const system = fakeSystem(false);
    const store = createThemeStore();
    const stop = watchSystemScheme(store.getState().syncWithSystem);
    expect(store.getState()).toMatchObject({ preference: 'system', scheme: 'light' });

    store.getState().setSkin('neon');
    system.switchTo('dark');
    system.switchTo('light');
    expect(store.getState()).toMatchObject({ preference: 'system', skin: 'neon', scheme: 'dark' });

    // Back on classic, "Sistem" follows the system again.
    store.getState().setSkin('classic');
    expect(store.getState().scheme).toBe('light');
    system.switchTo('dark');
    expect(store.getState().scheme).toBe('dark');
    stop();
  });

  it('keeps <html> dark under neon when the system switches, through useApplyTheme', () => {
    const system = fakeSystem(true);
    act(() => useThemeStore.setState({ preference: 'system', skin: 'neon', scheme: 'dark' }));
    const container = document.createElement('div');
    const root = createRoot(container);
    function Probe() {
      useApplyTheme();
      return null;
    }
    act(() => root.render(createElement(Probe)));
    act(() => system.switchTo('light'));
    expect(look()).toEqual({ dark: true, skin: 'neon', colorScheme: 'dark' });
    act(() => root.unmount());
  });

  it('picks up a change another tab made', () => {
    const store = createThemeStore();
    const stop = watchStoredTheme(store.getState().syncWithStorage);
    localStorage.setItem(SKIN_KEY, '"neon"');
    window.dispatchEvent(new StorageEvent('storage', { key: SKIN_KEY }));
    expect(store.getState()).toMatchObject({ skin: 'neon', scheme: 'dark' });
    stop();
  });
});

describe('the first-paint script in index.html', () => {
  const page = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../index.html'), 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? '';

  it('is there', () => {
    expect(script).toContain('tekrar.theme');
    expect(script).toContain('tekrar.skin');
  });

  // Security R-08: the server's content policy allows this one inline script
  // by its hash. Change the script and the hash in the nginx block with it.
  it('is the script the nginx content policy allows', () => {
    const hash = createHash('sha256').update(script, 'utf8').digest('base64');
    const conf = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../docs/guvenlik/nginx-guvenlik.conf'), 'utf8');
    expect(conf, `docs/guvenlik/nginx-guvenlik.conf içinde 'sha256-${hash}' olmalı`).toContain(`'sha256-${hash}'`);
  });

  const stored = [null, '"system"', '"light"', '"dark"', '"blue"', '{broken'];
  const skins = [null, '"classic"', '"neon"', '"pink"', '{broken'];

  it.each(stored.flatMap((theme) => skins.flatMap((skin) => [false, true].map((osDark) => ({ theme, skin, osDark })))))(
    'paints what the store would: theme $theme, skin $skin, system dark $osDark',
    ({ theme, skin, osDark }) => {
      fakeSystem(osDark);
      if (theme !== null) localStorage.setItem(THEME_KEY, theme);
      if (skin !== null) localStorage.setItem(SKIN_KEY, skin);

      new Function(script)();
      const fromScript = look();

      resetHtml();
      const state = createThemeStore().getState();
      applyTheme(state.scheme, state.skin);
      expect(fromScript).toEqual(look());
    },
  );
});
