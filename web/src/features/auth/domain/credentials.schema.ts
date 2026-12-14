import { z } from 'zod';

export const CredentialsSchema = z.object({
  email: z.email('Geçerli bir e-posta adresi yaz.'),
  password: z.string().min(8, 'Şifre en az 8 karakter olmalı.'),
});

export type Credentials = z.infer<typeof CredentialsSchema>;

/** "Şifremi unuttum": only the address the link goes to. */
export const ResetRequestSchema = CredentialsSchema.pick({ email: true });
export type ResetRequest = z.infer<typeof ResetRequestSchema>;

/** A new password, typed twice so a typo cannot lock the student out. */
export const NewPasswordSchema = z
  .object({
    password: CredentialsSchema.shape.password,
    repeat: z.string(),
  })
  .refine((values) => values.password === values.repeat, {
    message: 'İki şifre aynı değil.',
    path: ['repeat'],
  });
export type NewPassword = z.infer<typeof NewPasswordSchema>;

/**
 * Supabase sends an expired or already used email link back with the reason
 * in the address (#error_code=otp_expired). The sign-in page reads it so the
 * student learns why they are not signed in.
 */
export function expiredLinkIn(hash: string): boolean {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const code = params.get('error_code') ?? '';
  return code === 'otp_expired' || (params.get('error') === 'access_denied' && code !== '');
}
export type AuthMode = 'signIn' | 'signUp';

/**
 * Whether an email is on one of the school domains sign-up is open to (a
 * subdomain counts). An empty list means sign-up is open to everyone. The
 * server has the last word: it also lets in single listed addresses.
 */
export function emailOnSchoolDomain(email: string, domains: readonly string[]): boolean {
  if (domains.length === 0) return true;
  const host = email.trim().toLowerCase().split('@')[1] ?? '';
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/** The domains as the form shows them: "@ozu.edu.tr ya da @ozyegin.edu.tr". */
export function schoolDomainsText(domains: readonly string[]): string {
  const shown = domains.map((domain) => `@${domain}`);
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} ya da ${shown[shown.length - 1]}`;
}
