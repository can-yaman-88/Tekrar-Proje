import { SegmentedControl, useThemeStore, type SegmentOption, type ThemePreference } from '@shared/ui';
import { Monitor, Moon, Sun } from 'lucide-react';

const OPTIONS: readonly SegmentOption<ThemePreference>[] = [
  { value: 'system', label: 'Sistem', icon: Monitor },
  { value: 'light', label: 'Açık', icon: Sun },
  { value: 'dark', label: 'Koyu', icon: Moon },
];

/** Sistem / Açık / Koyu. Shown but resting under neon: the choice comes back as it was with classic. */
export function ThemeSelector() {
  const preference = useThemeStore((s) => s.preference);
  const neon = useThemeStore((s) => s.skin === 'neon');
  const setPreference = useThemeStore((s) => s.setPreference);
  return <SegmentedControl label="Tema" options={OPTIONS} value={preference} onChange={setPreference} disabled={neon} />;
}
