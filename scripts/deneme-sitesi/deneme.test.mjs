import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { paperHtml } from './deneme-kagidi.mjs';
import { describeRow, summary } from './sonuc.mjs';

const scenario = JSON.parse(await readFile(new URL('senaryo.json', import.meta.url), 'utf8'));

test('the paper holds every made-up course, with its list ready to copy', () => {
  const html = paperHtml(scenario);
  for (const course of scenario.dersler) assert.ok(html.includes(`<h2>${course.ad}</h2>`), course.ad);
  assert.equal(html.match(/<button/g)?.length, scenario.dersler.filter((course) => course.konular).length);
  assert.ok(html.includes('data-gun="12"'));
  assert.ok(html.includes('2. hafta\tKoşullu ifadeler'));
  assert.ok(!paperHtml({ ...scenario, ogrenci: '<script>' }).includes('Sen bugün <script>'));
});

test('results are told in words, measured from the sign-in to the applied plan', () => {
  const row = { hesap: 'arkadas1', giris: '2027-01-10T10:00:00Z', ders: 4, konu: 24, sinav: 2, plan: '2027-01-10T10:08:30Z', dolu_gun: 6, sayac: 1, biten: 1, elle_is: 1 };
  assert.match(describeRow(row), /girişten plana 8,5 dakika ✓/);
  assert.match(describeRow({ ...row, plan: '2027-01-10T10:14:00Z' }), /14 dakika ✗/);
  assert.match(describeRow({ ...row, plan: null }), /planı yok/);
  assert.match(describeRow({ ...row, giris: null }), /henüz girilmedi/);
  assert.equal(summary([row, { ...row, plan: null }, { ...row, giris: null }]), '2 kişi denedi, 1 tanesi 10 dakika içinde dolu bir hafta gördü.');
});
