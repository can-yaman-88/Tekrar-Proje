import { create } from 'zustand';
import { localStore } from '../../lib/storage';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ColorScheme = 'light' | 'dark';
/** The look over the scheme: the product's own colours, or green neon on near-black. */
export type ThemeSkin = 'classic' | 'neon';

/*
 * Also read by the inline script in index.html, before the first paint. The
 * keys, the values and the rules of `resolveScheme` and `applyTheme` must stay
 * the same in both places (theme.store.test.ts runs the script to check).
 */
export const THEME_KEY = 'tekrar.theme';
export const SKIN_KEY = 'tekrar.skin';
const DARK_QUERY = '(prefers-color-scheme: dark)';

const isPreference = (value: unknown): value is ThemePreference =>
  value === 'system' || value === 'light' || value === 'dark';

const isSkin = (value: unknown): value is ThemeSkin => value === 'classic' || value === 'neon';

/** Where the runtime cannot say (an old browser, a test), the system counts as light. */
const darkQuery = (): MediaQueryList | null =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null;

const systemScheme = (): ColorScheme => (darkQuery()?.matches ? 'dark' : 'light');

/**
 * Neon is drawn on a dark ground only, so it shows dark whatever the
 * preference says. The preference itself is kept as it was, for classic.
 */
export const resolveScheme = (preference: ThemePreference, skin: ThemeSkin): ColorScheme =>
  skin === 'neon' ? 'dark' : preference === 'system' ? systemScheme() : preference;

interface ThemeState {
  preference: ThemePreference;
  skin: ThemeSkin;
  scheme: ColorScheme;
  setPreference: (preference: ThemePreference) => void;
  setSkin: (skin: ThemeSkin) => void;
  toggleSkin: () => void;
  /** The system switched between light and dark; matters only on "system" in the classic skin. */
  syncWithSystem: () => void;
  /** Another tab changed the theme: read it back from storage. */
  syncWithStorage: () => void;
}

function readStored(): Pick<ThemeState, 'preference' | 'skin' | 'scheme'> {
  const preference = localStore.get(THEME_KEY, 'system', isPreference);
  const skin = localStore.get(SKIN_KEY, 'classic', isSkin);
  return { preference, skin, scheme: resolveScheme(preference, skin) };
}

/** A store that reads what this browser saved; the app keeps one (`useThemeStore`), tests make fresh ones. */
export const createThemeStore = () =>
  create<ThemeState>()((set, get) => ({
    ...readStored(),
    setPreference: (preference) => {
      localStore.set(THEME_KEY, preference);
      set({ preference, scheme: resolveScheme(preference, get().skin) });
    },
    setSkin: (skin) => {
      localStore.set(SKIN_KEY, skin);
      set({ skin, scheme: resolveScheme(get().preference, skin) });
    },
    toggleSkin: () => get().setSkin(get().skin === 'neon' ? 'classic' : 'neon'),
    syncWithSystem: () => {
      const scheme = resolveScheme(get().preference, get().skin);
      if (scheme !== get().scheme) set({ scheme });
    },
    syncWithStorage: () => set(readStored()),
  }));

export const useThemeStore = createThemeStore();

/**
 * Puts the scheme and the skin on <html>: the `dark:` and `neon:` variants and
 * the colour tokens in index.css look for `.dark` and `data-skin="neon"` there.
 */
export function applyTheme(scheme: ColorScheme, skin: ThemeSkin): void {
  const root = document.documentElement;
  root.classList.toggle('dark', scheme === 'dark');
  if (skin === 'neon') root.setAttribute('data-skin', 'neon');
  else root.removeAttribute('data-skin');
  root.style.colorScheme = scheme;
}

/** Follows the system's light/dark switch; returns the unsubscribe. */
export function watchSystemScheme(onChange: () => void): () => void {
  const media = darkQuery();
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

/** Follows a theme change made in another tab of the app; returns the unsubscribe. */
export function watchStoredTheme(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    // A null key: that tab cleared all of storage.
    if (event.key === null || event.key === THEME_KEY || event.key === SKIN_KEY) onChange();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
