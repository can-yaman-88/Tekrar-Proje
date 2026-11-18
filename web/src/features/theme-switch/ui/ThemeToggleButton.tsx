import { IconButton, useThemeStore } from '@shared/ui';
import { Moon, Sun } from 'lucide-react';
import { NEON_NEEDS_DARK } from './neonReason';

/**
 * Flips to the other scheme from whatever is showing now; the full choice
 * (with "Sistem") is in Ayarlar. Under neon it rests, and its hint says why:
 * focusable and hoverable, so the reason can be read. On a phone it is not
 * shown then, leaving the top bar's room to the page title.
 */
export function ThemeToggleButton() {
  const scheme = useThemeStore((s) => s.scheme);
  const neon = useThemeStore((s) => s.skin === 'neon');
  const setPreference = useThemeStore((s) => s.setPreference);
  if (neon) {
    return (
      <IconButton
        icon={Moon}
        label={`Açık/koyu seçimi kapalı: ${NEON_NEEDS_DARK}`}
        aria-disabled
        className="hidden cursor-not-allowed opacity-50 hover:bg-transparent hover:text-fg-muted sm:inline-flex"
      />
    );
  }
  const toDark = scheme === 'light';
  return (
    <IconButton
      icon={toDark ? Moon : Sun}
      label={toDark ? 'Koyu temaya geç' : 'Açık temaya geç'}
      onClick={() => setPreference(toDark ? 'dark' : 'light')}
    />
  );
}
