import { SETUP_LOOP } from '@domain/setup-guide';
import { LlmApiKeyCard } from '@features/llm-key';
import { ModuleSwitchesCard } from '@features/module-switches';
import { cn } from '@shared/lib/cn';
import { useDocumentTitle } from '@shared/lib/router';
import { Button, Card, FullPageLoader, Logo } from '@shared/ui';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { useWelcomePage, WELCOME_STEPS } from '../model/useWelcomePage';

const INTROS = [
  'Tekrar derslerini izlencelerinden okur, konuları günlere dağıtır ve sen çalıştıkça planı yeniden kurar. Üç kısa adımda uygulamayı kendine göre ayarlayalım.',
  'Kullanmayacağın bölümleri kapat; menüden kalkarlar. Verilerin silinmez, istediğin zaman Ayarlar’dan geri açarsın.',
  'İzlence okuma, günlük değerlendirme, Asistan ve Rehber bir yapay zekâ modeliyle çalışır. Ders eklemek ve haftanı planlamak için anahtar gerekmez; şimdi ekleyebilir ya da sonraya bırakabilirsin.',
];

/** İlk kurulum sihirbazı (/hos-geldin): three short screens before the app opens for the first time. */
export function WelcomePage() {
  const vm = useWelcomePage();
  useDocumentTitle('Hoş geldin');
  if (vm.isLoading) return <FullPageLoader label="Hazırlanıyor…" />;

  return (
    <div className="min-h-dvh bg-background px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div className="flex items-center justify-between gap-3">
          <Logo />
          <Button variant="ghost" size="sm" onClick={vm.onSkip} disabled={vm.isLeaving}>
            Şimdilik geç
          </Button>
        </div>
        <ol className="flex flex-wrap gap-2" aria-label="Adımlar">
          {WELCOME_STEPS.map((title, index) => (
            <li
              key={title}
              aria-current={index === vm.step ? 'step' : undefined}
              className={cn(
                'flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium',
                index === vm.step
                  ? 'border-primary bg-primary/5 text-fg'
                  : index < vm.step
                    ? 'border-border text-fg-muted'
                    : 'border-border text-fg-subtle',
              )}
            >
              <span className="tabular-nums">{index < vm.step ? <Check className="size-3.5" aria-hidden /> : index + 1}</span>
              {title}
            </li>
          ))}
        </ol>

        <Card>
          <div className="space-y-5 px-5 py-6 sm:px-7">
            <header className="space-y-1">
              <h1 className="text-xl font-semibold tracking-tight text-fg">
                {vm.step === 0 ? 'Tekrar’a hoş geldin' : WELCOME_STEPS[vm.step]}
              </h1>
              <p className="text-sm text-fg-muted">{INTROS[vm.step]}</p>
            </header>

            {vm.step === 0 ? (
              <div className="space-y-4">
                <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="Uygulama nasıl işler">
                  {SETUP_LOOP.map((stage, index) => (
                    <li key={stage.title} className="rounded-xl border border-border bg-surface px-3 py-2.5 shadow-soft">
                      <p className="text-xs font-semibold text-fg">
                        <span className="text-fg-subtle tabular-nums">{index + 1}.</span> {stage.title}
                      </p>
                      <p className="mt-0.5 text-xs text-fg-muted">{stage.text}</p>
                    </li>
                  ))}
                </ol>
                <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg-muted">
                  <li>Plan senin: önce gösterilir, sen uygulamadan hiçbir şey değişmez.</li>
                  <li>Takıldığında sağ üstteki “?” düğmesi Rehber’e o sayfayı sorar.</li>
                  <li>Verilerin senin: Ayarlar’dan hepsini indirir ya da hesabını silersin.</li>
                </ul>
              </div>
            ) : null}
            {vm.step === 1 ? <ModuleSwitchesCard /> : null}
            {vm.step === 2 ? <LlmApiKeyCard apiKey={vm.apiKey} /> : null}

            <div className="flex items-center justify-between gap-3 border-t border-border pt-5">
              <Button variant="ghost" icon={ArrowLeft} onClick={vm.onBack} disabled={vm.step === 0 || vm.isLeaving}>
                Geri
              </Button>
              <Button icon={vm.isLast ? Check : ArrowRight} onClick={vm.onNext} loading={vm.isLeaving}>
                {vm.isLast ? 'Kurulumu bitir' : 'Devam'}
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
