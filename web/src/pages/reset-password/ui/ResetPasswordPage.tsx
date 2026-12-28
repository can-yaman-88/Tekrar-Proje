import { APP } from '@domain/app-name';
import { NewPasswordForm, useNewPassword } from '@features/auth';
import { selectUserEmail, useSessionStore } from '@entities/session';
import { paths } from '@shared/config';
import { useDocumentTitle } from '@shared/lib/router';
import { buttonStyles, Card, CardBody, Logo } from '@shared/ui';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';

/**
 * /reset-password: where the "Şifremi unuttum" email link lands, already
 * signed in for this one step, and where Settings sends a student who wants
 * a new password. A page of its own, without the app's frame.
 */
export function ResetPasswordPage() {
  useDocumentTitle('Yeni şifre');
  const email = useSessionStore(selectUserEmail);
  const form = useNewPassword();

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <Logo />
        <Card>
          <CardBody className="space-y-3 pt-4">
            {form.saved ? (
              <div className="flex flex-col gap-4" role="status">
                <span className="inline-flex size-11 items-center justify-center rounded-full bg-surface-muted text-fg-muted">
                  <ShieldCheck className="size-5" aria-hidden />
                </span>
                <div className="space-y-2">
                  <h1 className="text-lg font-semibold text-fg">Yeni şifren kaydedildi</h1>
                  <p className="text-sm text-fg-muted">Bundan sonra bu şifreyle giriş yapacaksın; telefondaki uygulamada da aynı.</p>
                </div>
                <Link to={paths.home} className={buttonStyles({ size: 'lg', fullWidth: true })}>
                  {APP.to} geç
                </Link>
              </div>
            ) : (
              <>
                <div className="flex items-start gap-3">
                  <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-fg-muted">
                    <KeyRound className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <h1 className="text-lg font-semibold text-fg">Yeni şifreni seç</h1>
                    <p className="text-sm break-words text-fg-muted">
                      {email ? (
                        <>
                          <strong className="font-medium text-fg">{email}</strong> hesabı için.
                        </>
                      ) : (
                        'Hesabın için.'
                      )}
                    </p>
                  </div>
                </div>
                <NewPasswordForm form={form} />
                <p className="text-center text-sm text-fg-muted">
                  <Link to={paths.home} className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                    Vazgeç
                  </Link>
                </p>
              </>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
