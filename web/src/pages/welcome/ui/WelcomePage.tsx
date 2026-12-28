import { WeekTimeEditor } from '@features/capacity';
import { StudyStylePicker } from '@features/study-style';
import { cn } from '@shared/lib/cn';
import { useDocumentTitle } from '@shared/lib/router';
import { Button, Card, ErrorState, FullPageLoader, Logo, TestSiteStrip } from '@shared/ui';
import { ArrowLeft, ArrowRight, CalendarCheck, Check } from 'lucide-react';
import { useWelcomePage, WELCOME_STEPS } from '../model/useWelcomePage';
import { CoursesStep } from './CoursesStep';
import { ExamsStep } from './ExamsStep';
import { TopicsStep } from './TopicsStep';

const QUESTIONS = [
  { title: 'Bu dönem hangi derslerin var?', text: 'Adını yazıp Enter’a basman yeter. Dört kısa sorudan sonra ilk haftanın planı hazır olur.' },
  { title: 'Derslerinde neler işleniyor?', text: 'Plan, konuları günlere dağıtır. İzlencedeki haftalık listeyi yapıştır ya da konu girmeden geç.' },
  { title: 'Sınavların ne zaman?', text: 'Yaklaşan sınavın dersi planda öne geçer. Tarih belli değilse boş bırakıp sonra eklersin.' },
  { title: 'Hangi gün ne kadar çalışabilirsin?', text: 'Derste geçen saatleri sayma. Plan bir güne bundan fazla iş koymaz.' },
] as const;

/** İlk kurulum (/hos-geldin): four short questions before the app opens for the first time. */
export function WelcomePage() {
  const vm = useWelcomePage();
  useDocumentTitle('İlk kurulum');
  if (vm.isLoading) return <FullPageLoader label="Hazırlanıyor…" />;
  const question = QUESTIONS[vm.step] ?? QUESTIONS[0];

  return (
    <div className="min-h-dvh bg-background">
      <TestSiteStrip />
      <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-6 sm:py-10">
        <div className="flex items-center justify-between gap-3">
          <Logo />
          <Button variant="ghost" onClick={vm.onSkip} disabled={vm.isLeaving}>
            {vm.isReturning ? 'Kapat' : 'Sonra yaparım'}
          </Button>
        </div>
        <ol className="grid grid-cols-4 gap-2" aria-label="Sorular">
          {WELCOME_STEPS.map((title, index) => (
            <li
              key={title}
              aria-current={index === vm.step ? 'step' : undefined}
              className={cn(
                'flex items-center gap-2 border-t-2 pt-2 text-xs',
                index <= vm.step ? 'border-primary' : 'border-border',
                index === vm.step ? 'font-semibold text-fg' : 'text-fg-muted',
              )}
            >
              {index < vm.step ? <Check className="size-3.5 shrink-0" aria-label="Geçildi" /> : null}
              <span className="truncate">{title}</span>
            </li>
          ))}
        </ol>

        {vm.error ? (
          <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
        ) : (
          <Card>
            <div className="space-y-3 p-4 sm:p-6">
              <header className="space-y-1">
                <h1 className="text-xl font-semibold text-fg">{question.title}</h1>
                <p className="text-sm text-fg-muted">{question.text}</p>
              </header>

              {vm.step === 0 ? <CoursesStep courses={vm.courses} /> : null}
              {vm.step === 1 ? <TopicsStep courses={vm.courses} /> : null}
              {vm.step === 2 ? <ExamsStep courses={vm.courses} today={vm.today} /> : null}
              {vm.step === 3 ? <WeekTimeEditor week={vm.time} /> : null}
              {vm.step === 3 && vm.style.value !== undefined ? (
                <section className="space-y-3 border-t border-border pt-4">
                  <header className="space-y-1">
                    <h2 className="text-lg font-semibold text-fg">Bir konuyu nasıl çalışırsın?</h2>
                    <p className="text-sm text-fg-muted">Plan, her konu için görevleri buna göre çıkarır. Sonra Ayarlar › Planlama’dan değiştirebilirsin.</p>
                  </header>
                  <StudyStylePicker value={vm.style.value} onPick={vm.style.onPick} disabled={vm.isLeaving || vm.style.isSaving} />
                </section>
              ) : null}

              <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
                {vm.step > 0 ? (
                  <Button variant="ghost" size="lg" icon={ArrowLeft} onClick={vm.onBack} disabled={vm.isLeaving}>
                    Geri
                  </Button>
                ) : (
                  <span />
                )}
                <Button size="lg" icon={vm.isLast ? CalendarCheck : ArrowRight} onClick={() => void vm.onNext()} disabled={!vm.canGoOn} loading={vm.isLeaving || vm.isSaving}>
                  {vm.isLast ? 'İlk haftamı göster' : 'Devam'}
                </Button>
              </div>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
