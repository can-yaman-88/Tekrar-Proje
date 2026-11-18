import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../../config/env';
import type { Database } from './types';

export type TypedSupabaseClient = SupabaseClient<Database>;

export const supabase: TypedSupabaseClient = createClient<Database>(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, {
  auth: {
    // The session lives in this browser's localStorage under its own key, and
    // other tabs follow sign-in and sign-out through it.
    storageKey: 'tekrar.auth',
    persistSession: true,
    autoRefreshToken: true,
    // Email confirmation links land here with the session in the URL.
    detectSessionInUrl: true,
  },
});
