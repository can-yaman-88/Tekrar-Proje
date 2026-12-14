import { zodResolver } from '@hookform/resolvers/zod';
import { describeError } from '@shared/lib/errors';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { authenticate, readSignupDomains } from '../data/auth.api';
import {
  CredentialsSchema,
  emailOnSchoolDomain,
  schoolDomainsText,
  type AuthMode,
  type Credentials,
} from '../domain/credentials.schema';

/** Where to go after signing in is the router's business: the guest-only route redirects once a session exists. */
export function useAuthForm() {
  const [mode, setMode] = useState<AuthMode>('signIn');
  const form = useForm<Credentials>({
    resolver: zodResolver(CredentialsSchema),
    defaultValues: { email: '', password: '' },
  });
  // Sign-up is open to school addresses only; the form says which before the student tries.
  const domains = useQuery({
    queryKey: ['auth', 'signup-domains'],
    queryFn: readSignupDomains,
    enabled: mode === 'signUp',
    staleTime: 60 * 60_000,
  });
  const schoolDomains = domains.data ?? [];
  const email = useWatch({ control: form.control, name: 'email' });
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
    /** What is typed in the address box, so "Şifremi unuttum" can start from it. */
    email,
    errors: {
      email: form.formState.errors.email?.message ?? null,
      password: form.formState.errors.password?.message ?? null,
    },
    submitError: mutation.error ? describeError(mutation.error).message : null,
    /** On sign-up: which addresses may open an account; null when sign-up is open to all. */
    schoolHint: mode === 'signUp' && schoolDomains.length > 0 ? `Kayıt okul e-postasıyla: ${schoolDomainsText(schoolDomains)}.` : null,
    /** On sign-up: the typed address is not a school one (the server may still let a listed one in). */
    outsideSchool: mode === 'signUp' && email.includes('@') && !emailOnSchoolDomain(email, schoolDomains),
    isSubmitting: mutation.isPending,
    awaitingConfirmation: mode === 'signUp' && mutation.data?.needsConfirmation === true,
    confirmationEmail: mutation.variables?.email ?? null,
    onSubmit: form.handleSubmit((values) => mutation.mutate(values)),
  };
}

export type AuthFormController = ReturnType<typeof useAuthForm>;
