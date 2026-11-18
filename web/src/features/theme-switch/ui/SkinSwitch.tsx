import { Switch, useThemeStore } from '@shared/ui';

/** The neon skin as a setting: on or off, at once, in this browser. */
export function SkinSwitch({ labelledBy, className }: { labelledBy: string; className?: string }) {
  const neon = useThemeStore((s) => s.skin === 'neon');
  const setSkin = useThemeStore((s) => s.setSkin);
  return <Switch checked={neon} labelledBy={labelledBy} className={className} onChange={(on) => setSkin(on ? 'neon' : 'classic')} />;
}
