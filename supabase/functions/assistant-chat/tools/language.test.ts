import { assertEquals } from 'jsr:@std/assert@1';
import { materialLanguage } from './language.ts';

Deno.test('materialLanguage: English unless Turkish is asked for', () => {
  assertEquals(materialLanguage('K1 için 5 soruluk mini sınav hazırla'), 'en');
  assertEquals(materialLanguage('Bunu İngilizce yaz lütfen'), 'en');
  assertEquals(materialLanguage('özet çıkar', 'Isı ve iş tanımlarına odaklan.'), 'en');
});

Deno.test('materialLanguage: Turkish when the student asks for it', () => {
  assertEquals(materialLanguage('Türkçe yaz'), 'tr');
  assertEquals(materialLanguage('K1 için TÜRKÇE bir özet hazırla'), 'tr');
  assertEquals(materialLanguage('soruları türkçe olsun'), 'tr');
  assertEquals(materialLanguage('write the worksheet in Turkish'), 'tr');
  assertEquals(materialLanguage('quiz hazırla', 'Öğrenci belgeyi Türkçe istiyor; Türkçe hazırla.'), 'tr');
});

Deno.test('materialLanguage: mentions of Turkish that ask for something else', () => {
  assertEquals(materialLanguage('Türkçe değil, İngilizce yaz'), 'en');
  assertEquals(materialLanguage('terimlerin Türkçe karşılıklarını da yaz'), 'en');
  assertEquals(materialLanguage('türkçe terimleri ver'), 'en');
});
