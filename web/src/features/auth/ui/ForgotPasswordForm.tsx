import { Button, TextField } from '@shared/ui';
import { MailCheck } from 'lucide-react';
import type { ForgotPasswordController } from '../model/usePasswordReset';

export function ForgotPasswordForm({ form, onBack }: { form: ForgotPasswordController; onBack: () => void }) {
  if (form.sentTo) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <span className="inline-flex size-11 items-center justify-center rounded-full bg-surface-muted text-fg-muted">
          <MailCheck className="size-5" aria-hidden />
        </span>
        <div className="space-y-2">
          <h2 className="text-lg font-semibold text-fg">Gelen kutunu kontrol et</h2>
          <p className="text-sm text-fg-muted">
            <strong className="font-medium text-fg">{form.sentTo}</strong> adresiyle bir hesap varsa, şifreni yenileme
            bağlantısı birkaç dakika içinde gelir. Bağlantıyı açınca yeni şifreni seçeceğin sayfaya gelirsin.
          </p>
          <p className="text-sm text-fg-muted">Gelmezse gereksiz (spam) klasörüne de bak.</p>
        </div>
        <Button variant="secondary" onClick={onBack}>
          Girişe dön
        </Button>
      </div>
    );
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={form.onSubmit} noValidate>
      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight text-fg">Şifreni mi unuttun?</h2>
        <p className="text-sm text-fg-muted">E-posta adresini yaz, yeni şifre seçmen için bir bağlantı gönderelim.</p>
      </div>

      <TextField
        label="E-posta"
        type="email"
        autoComplete="email"
        inputMode="email"
        autoFocus
        placeholder="ad.soyad@universite.edu.tr"
        error={form.emailError}
        {...form.register('email')}
      />

      {form.submitError ? (
        <p role="alert" className="rounded-lg bg-danger-muted px-3 py-2 text-sm text-danger">
          {form.submitError}
        </p>
      ) : null}

      <Button type="submit" size="lg" fullWidth loading={form.isSubmitting}>
        Bağlantı gönder
      </Button>
      <p className="text-center text-sm text-fg-muted">
        <button type="button" onClick={onBack} className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
          Girişe dön
        </button>
      </p>
    </form>
  );
}
