import { isReasoningEffort, type ReasoningEffort } from './domain/reasoning-effort.ts';
import type { TypedClient } from './supabase.ts';

/** The model choice, how hard it thinks, and the key that pays for it, read together. */
export interface UserLlmSettings {
  model: string | null;
  apiKey: string | null;
  /** The thinking level from Settings; null lets the model think as it does by default. */
  effort: ReasoningEffort | null;
}

/** Postgres' "undefined column": a database from before the effort setting. */
const UNDEFINED_COLUMN = '42703';

/**
 * The model id and thinking level the student picked in Settings. Never
 * fatal: a failed read just means the project defaults are used.
 */
export async function readUserModelChoice(
  client: TypedClient,
  userId: string,
): Promise<{ model: string | null; effort: ReasoningEffort | null }> {
  const withEffort = await client.from('profiles').select('llm_model, llm_effort').eq('id', userId).maybeSingle();
  if (!withEffort.error) {
    const effort = withEffort.data?.llm_effort;
    return { model: withEffort.data?.llm_model ?? null, effort: isReasoningEffort(effort) ? effort : null };
  }
  if (withEffort.error.code !== UNDEFINED_COLUMN) {
    console.warn(JSON.stringify({ event: 'user_model_read_failed', userId, message: withEffort.error.message }));
    return { model: null, effort: null };
  }
  return { model: await readUserModel(client, userId), effort: null };
}

/**
 * The model id the student picked in Settings. Never fatal: a failed read just
 * means the project default is used.
 */
export async function readUserModel(client: TypedClient, userId: string): Promise<string | null> {
  const { data, error } = await client.from('profiles').select('llm_model').eq('id', userId).maybeSingle();
  if (error) {
    console.warn(JSON.stringify({ event: 'user_model_read_failed', userId, message: error.message }));
    return null;
  }
  return data?.llm_model ?? null;
}

/**
 * The student's own provider key, out of Vault.
 *
 * Only a service-role client can call this RPC; the key exists in the app's
 * reach for exactly as long as one HTTP request. A missing or failed read is
 * not fatal — the deployment's own key takes over.
 */
export async function readUserApiKey(client: TypedClient, userId: string): Promise<string | null> {
  const { data, error } = await client.rpc('read_llm_api_key', { p_user_id: userId });
  if (error) {
    console.warn(JSON.stringify({ event: 'user_key_read_failed', userId, message: error.message }));
    return null;
  }
  return typeof data === 'string' && data.length > 0 ? data : null;
}

/** Both settings in one round trip, for the flows that need them together. */
export async function readUserLlmSettings(client: TypedClient, userId: string): Promise<UserLlmSettings> {
  const [choice, apiKey] = await Promise.all([readUserModelChoice(client, userId), readUserApiKey(client, userId)]);
  return { model: choice.model, effort: choice.effort, apiKey };
}
