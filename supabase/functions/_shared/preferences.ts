// What the student chose about the app itself, read once per request and
// handed to whoever plans or answers for them: which parts are off.
import { type AppModuleId, isAppModuleId } from './domain/modules.ts';
import { HttpError } from './errors.ts';
import type { TypedClient } from './supabase.ts';

export interface StudentPreferences {
  /** The parts the student turned off (profiles.hidden_modules); ask with isModuleOpen(). */
  hiddenModules: readonly AppModuleId[];
}

/** An account with every part on: what tests and callers without a student use. */
export const DEFAULT_PREFERENCES: StudentPreferences = { hiddenModules: [] };

export async function readPreferences(client: TypedClient, userId: string): Promise<StudentPreferences> {
  const { data, error } = await client.from('profiles').select('hidden_modules').eq('id', userId).maybeSingle();
  // Never guessed: planning a closed part because one read failed would put
  // work on the board the student turned off.
  if (error) throw new HttpError('internal', 'Database error during load preferences.', { cause: error });
  return { hiddenModules: (data?.hidden_modules ?? []).filter(isAppModuleId) };
}
