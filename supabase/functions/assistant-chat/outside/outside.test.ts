import { assert, assertEquals, assertFalse, assertRejects, assertThrows } from 'jsr:@std/assert@1';
import { decodeEntities, htmlToText } from './html.ts';
import { latexToUnicode, replaceMath } from './latex.ts';
import { parseInline, parseMarkdown, renderPdf } from './pdf.ts';
import { assertPublicHost, checkUrl, FetchBlockedError, isPrivateIpv4, isPrivateIpv6, readLimited } from './safe-fetch.ts';
import { abstractFromInvertedIndex, normaliseUrl, providersFor } from './search.ts';

Deno.test('yerel ağ adresleri açılmaz: ad, IPv4, IPv6 ve tek etiketli adlar', () => {
  for (const url of [
    'http://localhost/x',
    'http://127.0.0.1/',
    'http://10.1.2.3/',
    'http://172.20.0.5/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://[fd00::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://kong/',
    'http://supabase_db_tekrar/',
    'http://printer.local/',
    'http://metadata.google.internal/',
    'http://2130706433/',
    'ftp://example.com/',
    'https://user:pass@example.com/',
    'https://example.com:8443/',
  ]) {
    assertThrows(() => checkUrl(url), FetchBlockedError, undefined, url);
  }
  assertEquals(checkUrl('https://tr.wikipedia.org/wiki/Carnot').hostname, 'tr.wikipedia.org');
  assertEquals(checkUrl('http://example.com:80/a').hostname, 'example.com');
  assertThrows(() => checkUrl('http://example.com/', { httpsOnly: true }), FetchBlockedError);
});

Deno.test('özel IP aralıkları doğru tanınır', () => {
  assert(isPrivateIpv4('100.64.0.1'));
  assert(isPrivateIpv4('172.31.255.255'));
  assertFalse(isPrivateIpv4('172.32.0.1'));
  assertFalse(isPrivateIpv4('8.8.8.8'));
  assert(isPrivateIpv6('fe80::1'));
  assert(isPrivateIpv6('::ffff:7f00:1'));
  assertFalse(isPrivateIpv6('2606:4700::1111'));
});

Deno.test('ad yerel bir adrese çözülüyorsa açılmaz; çözülemiyorsa ad kontrolü yeter', async () => {
  const url = new URL('https://evil.example.com/');
  await assertRejects(() => assertPublicHost(url, (_host, type) => Promise.resolve(type === 'A' ? ['10.0.0.7'] : [])), FetchBlockedError);
  await assertPublicHost(url, (_host, type) => Promise.resolve(type === 'A' ? ['93.184.216.34'] : []));
  await assertPublicHost(url, () => Promise.reject(new Deno.errors.PermissionDenied('no dns')));
});

Deno.test('gövde sınırda kesilir', async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < 10; i++) controller.enqueue(new Uint8Array(100).fill(65));
      controller.close();
    },
  });
  const { bytes, truncated } = await readLimited(stream, 250);
  assertEquals(bytes.byteLength, 250);
  assert(truncated);
});

Deno.test('sayfa metni: makale seçilir, menü ve betik atılır, varlıklar çözülür', () => {
  const html = `<html><head><title>Carnot &amp; verim</title><script>alert(1)</script></head><body>
    <nav>Ana sayfa | Giriş</nav>
    <article><h1>Carnot çevrimi</h1><p>Verim &#951; = 1 &minus; T<sub>c</sub>/T<sub>h</sub> ile verilir.[1]</p>
    <ul><li>İzotermal genleşme</li><li>Adyabatik genleşme</li></ul>
    ${'<p>Uzun açıklama cümlesi burada devam ediyor ve sayfa yeterince uzun.</p>'.repeat(10)}</article>
    <footer>© 2026</footer></body></html>`;
  const page = htmlToText(html, 10_000);
  assertEquals(page.title, 'Carnot & verim');
  assert(page.text.includes('Verim η = 1'));
  assert(page.text.includes('• İzotermal genleşme'));
  assertFalse(page.text.includes('alert'));
  assertFalse(page.text.includes('Ana sayfa'));
  assertFalse(page.text.includes('[1]'));
  assertEquals(decodeEntities('&ccedil;&#x11F;&unknown;'), 'çğ&unknown;');
});

Deno.test('LaTeX okunur Unicode olur', () => {
  assertEquals(latexToUnicode('\\eta = 1 - \\frac{T_c}{T_h}'), 'η = 1 − (T_c)/Tₕ');
  assertEquals(latexToUnicode('x^2 + y_1'), 'x² + y₁');
  assertEquals(latexToUnicode('\\sqrt{2}\\cdot\\pi'), '√2·π');
  assertEquals(latexToUnicode('\\Delta S = \\int \\frac{\\delta Q}{T}'), 'ΔS = ∫ δQ/T');
  assertEquals(latexToUnicode('25^\\circ C'), '25° C');
  assertEquals(latexToUnicode('\\text{verim} \\approx 0{,}4'), 'verim ≈ 0,4');
  assertEquals(replaceMath('Verim $\\eta$ ve $$x^2$$ fiyat 5\\$'), 'Verim η ve x² fiyat 5\\$');
});

Deno.test('Markdown blokları: başlık, liste, tablo, kod, matematik, alıntı', () => {
  const blocks = parseMarkdown(
    [
      '# Başlık',
      'Bir **kalın** ve *eğik* `kod` cümle.',
      '',
      '- bir',
      '  - iki',
      '1. üç',
      '',
      '| a | b |',
      '|---|---|',
      '| 1 | 2 |',
      '',
      '```',
      '  girintili',
      '```',
      '$$',
      '\\frac{a}{b}',
      '$$',
      '> alıntı',
      '---',
    ].join('\n'),
  );
  assertEquals(blocks.map((block) => block.type), ['heading', 'paragraph', 'list', 'table', 'code', 'math', 'quote', 'rule']);
  const list = blocks[2]!;
  assert(list.type === 'list');
  assertEquals(list.items.map((item) => [item.level, item.marker]), [[0, '•'], [1, '•'], [0, '1.']]);
  const code = blocks[4]!;
  assert(code.type === 'code' && code.lines[0] === '  girintili');
  assertEquals(parseInline('snake_case_ad değişmez').map((run) => run.style), ['regular']);
  assertEquals(parseInline('**a** _b_').map((run) => run.style), ['bold', 'regular', 'italic']);
});

Deno.test('PDF Türkçe karakterlerle yazılır ve geçerli bir PDF olur', async () => {
  const bytes = await renderPdf({
    title: 'Çalışma kâğıdı: ğüşıöç İĞÜŞÖÇ',
    subtitle: 'Rondelet · test',
    markdown: `## Özet\nVerim $\\eta$ 🎯 emoji düşer.\n\n${'Uzun paragraf. '.repeat(400)}\n\n| a | b |\n|---|---|\n| ş | ğ |`,
  });
  assertEquals(new TextDecoder().decode(bytes.subarray(0, 5)), '%PDF-');
  assert(bytes.byteLength > 5_000);
});

Deno.test('arama: OpenAlex özeti sıraya girer, aynı adres bir kez sayılır, anahtarsız sağlayıcılar', () => {
  assertEquals(abstractFromInvertedIndex({ verim: [1], Carnot: [0], yüksektir: [2] }), 'Carnot verim yüksektir');
  assertEquals(normaliseUrl('https://www.Example.com/a/#x'), normaliseUrl('http://example.com/a'));
  assertEquals(providersFor({}, 'quick'), ['wikipedia', 'openalex']);
  assertEquals(providersFor({ BRAVE_SEARCH_API_KEY: 'k' }, 'deep'), ['brave', 'wikipedia', 'openalex', 'arxiv']);
});
