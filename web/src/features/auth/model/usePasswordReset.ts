import { zodResolver } from '@hookform/resolvers/zod';
import { describeError } from '@shared/lib/errors';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { requestPasswordReset, updatePassword } from '../data/auth.api';
import { NewPasswordSchema, ResetRequestSchema, type NewPassword, type ResetRequest } from '../domain/credentials.schema';

/** "Şifremi unuttum" on the sign-in page: one address in, one email with a link out. */
export function useForgotPassword(initialEmail = '') {
  const form = useForm<ResetRequest>({
    resolver: zodResolver(ResetRequestSchema),
    defaultValues: { email: initialEmail },
  });
  const mutation = useMutation({
    networkMode: 'always',
    mutationFn: ({ email }: ResetRequest) => requestPasswordReset(email.trim()),
  });

  return {
    register: form.register,
    emailError: form.formState.errors.email?.message ?? null,
    submitError: mutation.error ? describeError(mutation.error).message : null,
    isSubmitting: mutation.isPending,
    /** The link is on its way (or there is no such account: the screen reads the same). */
    sentTo: mutation.isSuccess ? mutation.variables.email.trim() : null,
    onSubmit: form.handleSubmit((values) => mutation.mutate(values)),
  };
}

export type ForgotPasswordController = ReturnType<typeof useForgotPassword>;

/** The new-password page: after a reset link, or from Settings for a signed-in student. */
export function useNewPassword() {
  const form = useForm<NewPassword>({
    resolver: zodResolver(NewPasswordSchema),
    defaultValues: { password: '', repeat: '' },
  });
  const mutation = useMutation({
    networkMode: 'always',
    mutationFn: ({ password }: NewPassword) => updatePassword(password),
  });

  return {
    register: form.register,
    errors: {
      password: form.formState.errors.password?.message ?? null,
      repeat: form.formState.errors.repeat?.message ?? null,
    },
    submitError: mutation.error ? describeError(mutation.error).message : null,
    isSubmitting: mutation.isPending,
    saved: mutation.isSuccess,
    onSubmit: form.handleSubmit((values) => mutation.mutate(values)),
  };
}

export type NewPasswordController = ReturnType<typeof useNewPassword>;
