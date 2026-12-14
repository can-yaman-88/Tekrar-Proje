import { z } from 'zod';

export const CredentialsSchema = z.object({
  email: z.email('Geçerli bir e-posta adresi yaz.'),
  password: z.string().min(8, 'Şifre en az 8 karakter olmalı.'),
});

export type Credentials = z.infer<typeof CredentialsSchema>;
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
