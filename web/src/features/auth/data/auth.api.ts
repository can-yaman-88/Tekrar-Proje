import { supabase } from '@shared/api/supabase';
import { paths } from '@shared/config';
import { AppError, toAppError } from '@shared/lib/errors';
import type { AuthMode, Credentials } from '../domain/credentials.schema';

/** Supabase answers in English; these are the cases a student actually hits. */
const SCHOOL_ONLY = 'Kayıt şimdilik yalnızca okul e-postasıyla açık. Okulunun verdiği adresle dene.';

const MESSAGES: { match: RegExp; message: string }[] = [
  // The server's sign-up rule (supabase/migrations/20261214010000_school_email_signup.sql); Supabase Auth
  // reports the refused insert as a database error.
  { match: /signup_domain_not_allowed|database error saving new user/i, message: SCHOOL_ONLY },
  { match: /invalid login credentials/i, message: 'E-posta ya da şifre hatalı.' },
  { match: /email address .* is invalid|invalid email/i, message: 'Bu e-posta adresi geçersiz görünüyor.' },
  { match: /user already registered|already been registered/i, message: 'Bu e-posta zaten kayıtlı. Giriş yapmayı dene.' },
  { match: /email not confirmed/i, message: 'Önce e-postandaki onay bağlantısına tıkla.' },
  { match: /password should be at least/i, message: 'Şifre en az 8 karakter olmalı.' },
  { match: /weak password|pwned|leaked/i, message: 'Bu şifre çok zayıf ya da sızdırılmış bir listede. Başka bir şifre seç.' },
  { match: /email rate limit|over_email_send_rate_limit/i, message: 'Çok fazla e-posta gönderildi. Biraz bekle.' },
  { match: /signups not allowed|signup is disabled/i, message: 'Bu projede yeni kayıt kapalı.' },
  { match: /should be different from the old password|same_password/i, message: 'Yeni şifre eskisiyle aynı olamaz.' },
  { match: /auth session missing|session_not_found|refresh token/i, message: 'Bağlantının süresi dolmuş. Giriş ekranından yeni bir şifre bağlantısı iste.' },
];

const translate = (message: string): string =>
  MESSAGES.find((entry) => entry.match.test(message))?.message ?? message;

export interface AuthResult {
  /** A new account that must confirm its email before it can sign in. */
  needsConfirmation: boolean;
}

export async function authenticate(mode: AuthMode, { email, password }: Credentials): Promise<AuthResult> {
  const { data, error } =
    mode === 'signIn'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({
          email,
          password,
          // The confirmation link brings the student back to this site, signed in.
          options: { emailRedirectTo: `${window.location.origin}${paths.home}` },
        });
  if (!error) return { needsConfirmation: data.session === null };

  if (mode === 'signUp' && /signup_domain_not_allowed|database error saving new user/i.test(error.message)) {
    throw new AppError('validation', SCHOOL_ONLY, { cause: error });
  }
  throw authError(error);
}

function authError(error: { message: string; status?: number }): AppError {
  if (error.status === 429) {
    return new AppError('rate_limited', 'Çok fazla deneme. Biraz sonra tekrar dene.', { cause: error });
  }
  if (error.status !== undefined && error.status >= 400 && error.status < 500) {
    return new AppError('validation', translate(error.message), { cause: error });
  }
  return toAppError(error);
}

/**
 * "Şifremi unuttum": Supabase mails a one-time link that brings the student
 * back to the new-password page. It answers the same whether or not the
 * address has an account, so the form never tells a stranger who is signed up.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}${paths.resetPassword}`,
  });
  if (error) throw authError(error);
}

/** Sets the signed-in student's password: after a reset link, or from Settings. */
export async function updatePassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw authError(error);
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut();
  if (error) throw toAppError(error);
}

/**
 * The school domains sign-up is open to, for the form's hint. Never fatal: a
 * database from before the rule, or a failed read, shows no hint.
 */
export async function readSignupDomains(): Promise<string[]> {
  const { data, error } = await supabase.rpc('signup_domains');
  if (error || !Array.isArray(data)) return [];
  return data.filter((domain): domain is string => typeof domain === 'string');
}
