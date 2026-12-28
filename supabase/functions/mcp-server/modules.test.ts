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

Deno.test('a mail becomes a MAS task only while both parts are on; the rest of the radar needs its own', () => {
  const convert = { convert: [{ alert: 'ME1a2b3c4d' }] };
  assertEquals(closedModuleError('mas_manage_radar', ['mas'], convert)?.details, { module: 'mas' });
  assertEquals(closedModuleError('mas_manage_radar', ['mas'], { dismiss: ['ME1a2b3c4d'] }), null);
  assertEquals(closedModuleError('mas_manage_radar', ['gmail_radar'], convert)?.details, { module: 'gmail_radar' });
  assertEquals(closedModuleError('mas_manage_radar', [], convert), null);
});

Deno.test('waiting proposals asked for by kind answer that their part is closed; the whole list still opens', () => {
  assertEquals(closedModuleError('list_pending_cards', ['cards'], { kind: 'cards' })?.details, { module: 'cards' });
  assertEquals(closedModuleError('list_pending_cards', ['notebook'], { kind: 'mistakes' })?.details, { module: 'notebook' });
  assertEquals(closedModuleError('list_pending_cards', ['radar'], { kind: 'school' })?.details, { module: 'radar' });
  assertEquals(closedModuleError('list_pending_cards', ['cards', 'notebook', 'radar'], { kind: 'plan' }), null);
  assertEquals(closedModuleError('list_pending_cards', ['cards', 'notebook', 'radar'], {}), null);
});

Deno.test('with Dış Asistan turned off every tool answers that it is closed', () => {
  for (const name of names) {
    assertEquals(closedModuleError(name, ['outside_assistant'])?.details, { module: 'outside_assistant' }, name);
  }
  assert(closedModuleError('get_state', ['outside_assistant'])?.message.includes('“Dış Asistan” bölümü kapalı'));
});
