import { z } from 'zod';

export const CredentialsSchema = z.object({
  email: z.email('Geçerli bir e-posta adresi yaz.'),
  password: z.string().min(8, 'Şifre en az 8 karakter olmalı.'),
});

export type Credentials = z.infer<typeof CredentialsSchema>;
export type AuthMode = 'signIn' | 'signUp';
