import { APP_NAME } from '@domain/app-name';
import { AuthForm, expiredLinkIn, ForgotPasswordForm, useAuthForm, useForgotPassword } from '@features/auth';
import { SkinToggleButton, ThemeToggleButton } from '@features/theme-switch';
import { paths } from '@shared/config';
import { useDocumentTitle } from '@shared/lib/router';
import { Callout, Logo, TestSiteStrip } from '@shared/ui';
import { BookOpenCheck, CalendarRange, MessageSquareText, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';

const HIGHLIGHTS: { icon: LucideIcon; title: string; text: string }[] = [
  {
    icon: BookOpenCheck,
    title: 'İzlenceden plana',
    text: 'Dersini elle ekle ya da izlence PDF’ini yükle: konular ve sınav tarihleri ondan çıkar.',
  },
  {
    icon: CalendarRange,
    title: 'Haftana göre bir plan',
    text: 'Kapasitene, ders programına ve yaklaşan sınavlara göre görevler.',
  },
  {
    icon: MessageSquareText,
    title: 'Akşam iki cümle yeter',
    text: 'Gününü yaz; ne yaptığını anlayıp planı ve tekrar takvimini günceller.',
  },
];

/**
 * An email link that has expired or was already used comes back with the
 * reason in the address; the guard that sent the student here kept it.
 */
function useExpiredLink(): boolean {
  const location = useLocation();
  const from = (location.state as { from?: { hash?: unknown } } | null)?.from;
  const hash = typeof from?.hash === 'string' && from.hash !== '' ? from.hash : location.hash;
  return expiredLinkIn(hash);
}

export function SignInPage() {
  const form = useAuthForm();
  const [forgot, setForgot] = useState(false);
  const expiredLink = useExpiredLink();
  useDocumentTitle(forgot ? 'Şifremi unuttum' : form.mode === 'signIn' ? 'Giriş yap' : 'Hesap oluştur');

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <aside className="relative hidden overflow-hidden border-r border-border bg-surface lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-40 -left-40 size-[34rem] rounded-full bg-primary-muted opacity-70 blur-3xl"
        />
        <Logo className="relative" />
        <div className="relative max-w-lg space-y-10">
          <div className="space-y-3">
            <h1 className="text-2xl leading-tight font-semibold tracking-tight text-fg">
              Daha çok çöz,
              <br />
              daha az unut.
            </h1>
            <p className="text-sm text-fg-muted">
              Mühendislik öğrencileri için, gününe göre kendini güncelleyen bir çalışma planı.
            </p>
          </div>
          <ul className="space-y-3">
            {HIGHLIGHTS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-4">
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-fg-muted">
                  <Icon className="size-5" aria-hidden />
                </span>
                <div>
                  <p className="font-medium text-fg">{title}</p>
                  <p className="text-sm text-fg-muted">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-fg-muted">Telefondaki {APP_NAME} uygulamasıyla aynı hesap ve aynı veriler.</p>
      </aside>

      <main className="flex flex-col">
        <TestSiteStrip />
        <div className="flex items-center justify-between p-4 sm:p-6">
          <Logo className="lg:invisible" />
          <div className="flex items-center gap-1">
            <SkinToggleButton />
            <ThemeToggleButton />
          </div>
        </div>
        <div className="flex flex-1 items-center justify-center px-4 pb-16 sm:px-6">
          <div className="w-full max-w-sm">
            {expiredLink ? (
              <Callout tone="warning" title="Bağlantının süresi dolmuş" className="mb-6">
                E-postadaki bağlantı ya eskimiş ya da daha önce kullanılmış. Şifre bağlantısıysa aşağıdan "Şifremi unuttum" ile
                yenisini iste.
              </Callout>
            ) : null}
            {forgot ? (
              <ForgotFlow initialEmail={form.email} onBack={() => setForgot(false)} />
            ) : (
              <AuthForm form={form} onForgotPassword={() => setForgot(true)} />
            )}
            <p className="mt-6 text-center text-xs text-fg-muted">
              Verilerinin nasıl işlendiğini{' '}
              <Link to={paths.privacy} className="underline underline-offset-2 hover:text-fg">
                Aydınlatma Metni
              </Link>
              'nde okuyabilirsin.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}

/** A component of its own so the reset form starts fresh, from what was typed, each time it opens. */
function ForgotFlow({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const form = useForgotPassword(initialEmail);
  return <ForgotPasswordForm form={form} onBack={onBack} />;
}
