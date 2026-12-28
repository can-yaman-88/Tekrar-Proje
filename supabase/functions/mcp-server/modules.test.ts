import { assert, assertEquals } from 'jsr:@std/assert@1';
import { closedModuleError, TOOL_MODULES } from './modules.ts';
import { TOOLS } from './tools.ts';

const names = new Set(TOOLS.map((tool) => tool.name));

Deno.test('every tool named with a part exists, and every MAS tool has one', () => {
  for (const name of Object.keys(TOOL_MODULES)) assert(names.has(name), `${name} diye bir araç yok`);
  for (const name of names) if (name.startsWith('mas_')) assert(name in TOOL_MODULES, `${name} hiçbir bölüme bağlı değil`);
});

Deno.test('a tool of a closed part answers kindly that it is closed', () => {
  const error = closedModuleError('create_flashcards', ['cards']);
  assertEquals(error?.code, 'MODULE_CLOSED');
  assertEquals(error?.retryable, false);
  assertEquals(error?.details, { module: 'cards' });
  assert(error?.message.includes('“Kartlar” bölümü kapalı'));
});

Deno.test('the same tool works with its part on, and the core tools always', () => {
  assertEquals(closedModuleError('create_flashcards', []), null);
  assertEquals(closedModuleError('create_flashcards', ['mas']), null);
  for (const name of ['get_state', 'change_tasks', 'preview_plan', 'checkin', 'create_quiz', 'toString']) {
    assertEquals(closedModuleError(name, ['cards', 'notebook', 'notes', 'mas', 'spaced_review']), null, name);
  }
});
