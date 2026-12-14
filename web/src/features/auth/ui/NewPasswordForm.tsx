import { Button, PasswordField } from '@shared/ui';
import type { NewPasswordController } from '../model/usePasswordReset';

export function NewPasswordForm({ form }: { form: NewPasswordController }) {
  return (
    <form className="flex flex-col gap-4" onSubmit={form.onSubmit} noValidate>
      <PasswordField
        label="Yeni şifre"
        autoComplete="new-password"
        autoFocus
        hint="En az 8 karakter."
        error={form.errors.password}
        {...form.register('password')}
      />
      <PasswordField
        label="Yeni şifre (tekrar)"
        autoComplete="new-password"
        error={form.errors.repeat}
        {...form.register('repeat')}
      />

      {form.submitError ? (
        <p role="alert" className="rounded-lg bg-danger-muted px-3 py-2 text-sm text-danger">
          {form.submitError}
        </p>
      ) : null}

      <Button type="submit" size="lg" fullWidth loading={form.isSubmitting}>
        Şifreyi kaydet
      </Button>
    </form>
  );
}
