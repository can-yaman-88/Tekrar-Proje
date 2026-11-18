import { z } from 'zod';

const EnvSchema = z.object({
  VITE_SUPABASE_URL: z.url(),
  VITE_SUPABASE_ANON_KEY: z.string().min(1),
});

// Each variable is referenced statically so Vite can inline it at build time.
const parsed = EnvSchema.safeParse({
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
  VITE_SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY,
});

/**
 * Set when the build has no usable Supabase configuration. The app shows it
 * as a readable page; throwing here would leave a blank one.
 */
export const envError: string | null = parsed.success
  ? null
  : 'Supabase ayarları eksik. web/.env dosyasında VITE_SUPABASE_URL ve VITE_SUPABASE_ANON_KEY tanımlı olmalı; sonra geliştirme sunucusunu yeniden başlat ya da yeniden derle.';

export const env = parsed.success
  ? parsed.data
  : { VITE_SUPABASE_URL: 'http://127.0.0.1', VITE_SUPABASE_ANON_KEY: 'missing' };
