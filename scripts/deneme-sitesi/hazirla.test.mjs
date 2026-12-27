import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { refusal, withPassword } from './hazirla.mjs';

test('a project with real accounts is refused', () => {
  assert.equal(refusal(0), null);
  assert.equal(refusal(3), null);
  assert.match(refusal(4), /gerçek proje olabilir/);
});

test('both account scripts take the password as an SQL string', async () => {
  for (const file of ['okul-demo.sql', 'deneme-hesaplari.sql']) {
    const sql = await readFile(new URL(`../../supabase/scripts/${file}`, import.meta.url), 'utf8');
    assert.match(withPassword(sql, "Ali'nin $& şifresi"), /v_password {2}text := 'Ali''nin \$& şifresi';/, file);
  }
  assert.throws(() => withPassword("'BURAYA-DEMO-SIFRESI'", 'kısa'));
  assert.throws(() => withPassword('select 1', 'uzun-bir-sifre'));
});
