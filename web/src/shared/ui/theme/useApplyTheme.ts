import { useEffect, useLayoutEffect } from 'react';
import { applyTheme, useThemeStore, watchStoredTheme, watchSystemScheme } from './theme.store';

/**
 * Keeps <html> in step with the chosen theme and skin, with the operating
 * system (on "system") and with other tabs of the app. Mount once.
 */
export function useApplyTheme(): void {
  const scheme = useThemeStore((s) => s.scheme);
  const skin = useThemeStore((s) => s.skin);
  const syncWithSystem = useThemeStore((s) => s.syncWithSystem);
  const syncWithStorage = useThemeStore((s) => s.syncWithStorage);

  // Before paint: the CSS colours change in the same frame as the ones drawn from JS (the timer's).
  useLayoutEffect(() => applyTheme(scheme, skin), [scheme, skin]);
  useEffect(() => watchSystemScheme(syncWithSystem), [syncWithSystem]);
  useEffect(() => watchStoredTheme(syncWithStorage), [syncWithStorage]);
}
