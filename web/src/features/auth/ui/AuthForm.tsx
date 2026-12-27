import { Button, PasswordField, TextField } from '@shared/ui';
import { MailCheck } from 'lucide-react';
import type { AuthFormController } from '../model/useAuthForm';

export function AuthForm({ form, onForgotPassword }: { form: AuthFormController; onForgotPassword?: () => void }) {
  const isSignIn = form.mode === 'signIn';

  if (form.awaitingConfirmation) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <span className="inline-flex size-11 items-center justify-center rounded-full bg-surface-muted text-fg-muted">
          <MailCheck className="size-5" aria-hidden />
        </span>
        <div className="space-y-2">
          <h2 className="text-lg font-semibold text-fg">Gelen kutunu kontrol et</h2>
          <p className="text-sm text-fg-muted">
            {form.confirmationEmail ? <strong className="font-medium text-fg">{form.confirmationEmail}</strong> : 'E-posta'}{' '}
            adresine bir onay bağlantısı gönderdik. Bağlantıyı açınca buraya giriş yapmış olarak döneceksin.
          </p>
        </div>
        <Button variant="secondary" onClick={form.toggleMode}>
          Girişe dön
        </Button>
      </div>
    );
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={form.onSubmit} noValidate>
      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight text-fg">{isSignIn ? 'Giriş yap' : 'Hesap oluştur'}</h2>
        <p className="text-sm text-fg-muted">
          {isSignIn ? 'Telefondaki hesabınla aynı e-posta ve şifre.' : 'Planın, değerlendirmelerin ve tekrarların bu hesapta tutulur.'}
        </p>
      </div>

      <TextField
        label="E-posta"
        type="email"
        autoComplete="email"
        inputMode="email"
        autoFocus
        placeholder="ad.soyad@universite.edu.tr"
        hint={
          form.outsideSchool
            ? `Bu adres okul adresi gibi görünmüyor. ${form.schoolHint ?? ''}`.trim()
            : (form.schoolHint ?? undefined)
        }
        error={form.errors.email}
        {...form.register('email')}
      />
      <PasswordField
        label="Şifre"
        autoComplete={isSignIn ? 'current-password' : 'new-password'}
        hint={isSignIn ? undefined : 'En az 8 karakter.'}
        error={form.errors.password}
        {...form.register('password')}
      />
      {isSignIn && onForgotPassword ? (
        <button
          type="button"
          onClick={onForgotPassword}
          className="-mt-2 self-end text-sm font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
        >
          Şifremi unuttum
        </button>
      ) : null}

      {form.submitError ? (
        <p role="alert" className="rounded-lg bg-danger-muted px-3 py-2 text-sm text-danger">
          {form.submitError}
        </p>
      ) : null}

      <Button type="submit" size="lg" fullWidth loading={form.isSubmitting}>
        {isSignIn ? 'Giriş yap' : 'Hesap oluştur'}
      </Button>
      <p className="text-center text-sm text-fg-muted">
        {isSignIn ? 'Hesabın yok mu?' : 'Hesabın var mı?'}{' '}
        <button type="button" onClick={form.toggleMode} className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
          {isSignIn ? 'Oluştur' : 'Giriş yap'}
        </button>
      </p>
    </form>
  );
}
