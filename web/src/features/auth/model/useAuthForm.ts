import { zodResolver } from '@hookform/resolvers/zod';
import { describeError } from '@shared/lib/errors';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { authenticate } from '../data/auth.api';
import { CredentialsSchema, type AuthMode, type Credentials } from '../domain/credentials.schema';

/** Where to go after signing in is the router's business: the guest-only route redirects once a session exists. */
export function useAuthForm() {
  const [mode, setMode] = useState<AuthMode>('signIn');
  const form = useForm<Credentials>({
    resolver: zodResolver(CredentialsSchema),
    defaultValues: { email: '', password: '' },
  });
  const mutation = useMutation({
    // Signing in is never queued for later: it works now or says why not.
    networkMode: 'always',
    mutationFn: (values: Credentials) => authenticate(mode, values),
  });

  return {
    mode,
    toggleMode: () => {
      mutation.reset();
      form.clearErrors();
      setMode((m) => (m === 'signIn' ? 'signUp' : 'signIn'));
    },
    register: form.register,
    errors: {
      email: form.formState.errors.email?.message ?? null,
      password: form.formState.errors.password?.message ?? null,
    },
    submitError: mutation.error ? describeError(mutation.error).message : null,
    isSubmitting: mutation.isPending,
    awaitingConfirmation: mode === 'signUp' && mutation.data?.needsConfirmation === true,
    confirmationEmail: mutation.variables?.email ?? null,
    onSubmit: form.handleSubmit((values) => mutation.mutate(values)),
  };
}

export type AuthFormController = ReturnType<typeof useAuthForm>;
