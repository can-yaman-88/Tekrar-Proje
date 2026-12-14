import { assertEquals } from 'jsr:@std/assert@1';
import { removalBatches, sameEmail } from './plan.ts';

const ME = 'd5100000-0000-4000-8000-0000000000a1';

Deno.test('dosyalar kovaya göre ve parti parti silinir', () => {
  const files = [
    { bucket: 'attachments', path: `${ME}/a.pdf` },
    { bucket: 'assistant-files', path: `${ME}/b.png` },
    { bucket: 'attachments', path: `${ME}/c/d.pdf` },
    { bucket: 'attachments', path: `${ME}/e.pdf` },
  ];
  assertEquals(removalBatches(files, ME, 2), [
    { bucket: 'assistant-files', paths: [`${ME}/b.png`] },
    { bucket: 'attachments', paths: [`${ME}/a.pdf`, `${ME}/c/d.pdf`] },
    { bucket: 'attachments', paths: [`${ME}/e.pdf`] },
  ]);
});

Deno.test('öğrencinin klasöründe olmayan dosyaya hiç dokunulmaz', () => {
  const files = [
    { bucket: 'attachments', path: 'baska-biri/a.pdf' },
    { bucket: 'attachments', path: `${ME}x/a.pdf` },
  ];
  assertEquals(removalBatches(files, ME), []);
});

Deno.test('e-posta büyük-küçük harf ve boşluk farkını önemsemez', () => {
  assertEquals(sameEmail('Ali@ozu.edu.tr', '  ali@OZU.edu.tr '), true);
  assertEquals(sameEmail('ali@ozu.edu.tr', 'veli@ozu.edu.tr'), false);
  assertEquals(sameEmail(null, 'ali@ozu.edu.tr'), false);
});
