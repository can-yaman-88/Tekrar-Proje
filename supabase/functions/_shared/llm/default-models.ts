import type { Env } from '../env.ts';

/**
 * The model a call uses when neither the student nor the deployment
 * (LLM_MODEL) picked one. The only place it is written: when a provider
 * retires a model, change it here and every function follows.
 *
 * On OpenRouter it has to support strict structured outputs. OpenRouter took
 * google/gemini-2.5-flash down on 2026-12-01.
 */
export const DEFAULT_MODELS: Record<Env['LLM_PROVIDER'], string> = {
  openai: 'gpt-5-mini',
  openrouter: 'google/gemini-3.5-flash-lite',
  gemini: 'gemini-3.5-flash-lite',
};
