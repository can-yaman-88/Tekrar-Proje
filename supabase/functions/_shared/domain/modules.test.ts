import { assert, assertEquals } from 'jsr:@std/assert@1';
import { APP_MODULE_LABELS, isAppModuleId, isModuleOpen, moduleClosedText } from './modules.ts';

Deno.test('a part is on unless the student turned it off', () => {
  assertEquals(isModuleOpen([], 'cards'), true);
  assertEquals(isModuleOpen(['cards'], 'cards'), false);
  assertEquals(isModuleOpen(['cards'], 'notebook'), true);
});

Deno.test('only known names are parts, never what every object carries', () => {
  assertEquals(isAppModuleId('spaced_review'), true);
  for (const name of ['settings', 'toString', '', null, 3]) assertEquals(isAppModuleId(name), false);
});

Deno.test('the closed answer names the part and where it opens', () => {
  for (const [id, label] of Object.entries(APP_MODULE_LABELS)) {
    const text = moduleClosedText(id as keyof typeof APP_MODULE_LABELS);
    assert(text.includes(label) && text.includes('kapalı') && text.includes('Kullandığın bölümler'), id);
  }
});

Deno.test('the names are the ones the database takes', async () => {
  const sql = await Deno.readTextFile(new URL('../../../migrations/20261229090000_modules_on_server.sql', import.meta.url));
  const list = [...(sql.split('hidden_modules <@ array[')[1] ?? '').split(']::text[]')[0]!.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
  assertEquals(list.sort(), Object.keys(APP_MODULE_LABELS).sort());
});
