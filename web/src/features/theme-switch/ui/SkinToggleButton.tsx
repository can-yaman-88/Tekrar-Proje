import { cn } from '@shared/lib/cn';
import { IconButton, useThemeStore } from '@shared/ui';
import { Zap } from 'lucide-react';

/** One press between the classic colours and green neon; the light/dark choice under it is kept. */
export function SkinToggleButton({ className }: { className?: string }) {
  const neon = useThemeStore((s) => s.skin === 'neon');
  const toggleSkin = useThemeStore((s) => s.toggleSkin);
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
