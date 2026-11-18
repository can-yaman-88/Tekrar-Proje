import { NEON_NEEDS_DARK, SkinSwitch, ThemeSelector } from '@features/theme-switch';
import { Card, CardHeader, useThemeStore } from '@shared/ui';
import { Palette, Zap } from 'lucide-react';

export function AppearanceCard() {
  const neon = useThemeStore((s) => s.skin === 'neon');
  return (
    <Card>
      <CardHeader
        icon={Palette}
        title="Görünüm"
        description={
          neon
            ? `${NEON_NEEDS_DARK}; klasik temaya dönünce bu seçim olduğu gibi geri gelir.`
            : '“Sistem” bilgisayarının açık/koyu ayarını izler. Seçim yalnızca bu tarayıcıda saklanır.'
        }
        actions={<ThemeSelector />}
        className="flex-wrap pb-5"
      />
      <div className="flex items-start gap-3 border-t border-border px-5 py-4">
        <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-primary">
          <Zap className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p id="neon-skin-label" className="text-[15px] font-semibold text-fg">
            Yeşil neon tema
          </p>
          <p className="text-[13px] text-fg-muted">Bütün ekranlar, MAS ve zamanlayıcı koyu zeminde yeşil neonla çizilir; üst çubuktaki ⚡ ile de açılıp kapanır.</p>
        </div>
        <SkinSwitch labelledBy="neon-skin-label" className="mt-1" />
      </div>
    </Card>
  );
}
