// Which key an account's calls use, once the deployment limits its own key.
import { assertEquals } from 'jsr:@std/assert@1';
import type { Env } from './env.ts';
import { keyFor } from './user-model.ts';

const OWNER = '0b1c2d3e-0000-4000-8000-000000000001';
const STUDENT = '0b1c2d3e-0000-4000-8000-000000000002';
const limited = { LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-proje', LLM_PROJECT_KEY_USERS: OWNER } as Env;

Deno.test('öğrencinin kendi anahtarı her zaman önce gelir', () => {
  assertEquals(keyFor(limited, STUDENT, 'sk-or-ogrenci'), 'sk-or-ogrenci');
  assertEquals(keyFor(limited, OWNER, 'sk-or-sahip'), 'sk-or-sahip');
});

Deno.test('listedeki hesap anahtarsızsa projenin anahtarını alır', () => {
  assertEquals(keyFor(limited, OWNER, null), 'sk-or-proje');
});

Deno.test('listede olmayan öğrenci anahtarsızsa anahtarı olmaz', () => {
  assertEquals(keyFor(limited, STUDENT, null), null);
});

Deno.test('"*" ile karar sağlayıcıya kalır, liste yoksa anahtar yok (R-10)', () => {
  const everyone = { LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-proje', LLM_PROJECT_KEY_USERS: '*' } as Env;
  assertEquals(keyFor(everyone, STUDENT, null), null);
  const unset = { LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-proje' } as Env;
  assertEquals(keyFor(unset, OWNER, null), null);
  assertEquals(keyFor(null, STUDENT, null), null);
});
