import { cn } from '@shared/lib/cn';
import { IconButton, useThemeStore } from '@shared/ui';
import { Zap } from 'lucide-react';
import { useNeonOffered } from '../model/useNeonOffered';

/** One press between the classic colours and green neon; the light/dark choice under it is kept. Only where neon is offered. */
export function SkinToggleButton({ className }: { className?: string }) {
  const neon = useThemeStore((s) => s.skin === 'neon');
  const toggleSkin = useThemeStore((s) => s.toggleSkin);
  const offered = useNeonOffered();
  if (!offered) return null;
  return (
    <IconButton
      icon={Zap}
      label={neon ? 'Klasik temaya geç' : 'Yeşil neon temaya geç'}
      aria-pressed={neon}
      className={cn(neon && 'text-primary hover:text-primary', className)}
      onClick={toggleSkin}
    />
  );
}
