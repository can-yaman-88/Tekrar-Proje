// Reading stored files for the model at the lowest price that is still the
// whole of it (_shared/files/file-text.ts). Lives here for this function's
// import map (unpdf, pdf-lib): cd supabase/functions/file-text && deno test --allow-all
import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { LlmProvider, StructuredRequest, StructuredResult } from '../_shared/llm/index.ts';
import {
  joinPages,
  type KeptText,
  meaningful,
  readKept,
  readStoredFile,
  readTextLayer,
  sha256Hex,
  splitPdf,
  type TextKeeper,
  type TextMethod,
} from '../_shared/files/file-text.ts';

/** A PDF of `pages` pages; with `text`, each page says it, as a text layer. */
async function makePdf(pages: number, text: string | null): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const page = doc.addPage([400, 300]);
    if (text) page.drawText(`${text} page ${i}`, { x: 30, y: 200, size: 14, font });
  }
  return await doc.save();
}

class MemoryKeeper implements TextKeeper {
  readonly rows = new Map<string, KeptText>();
  get(sha256: string): Promise<Partial<Record<TextMethod, KeptText>>> {
    const out: Partial<Record<TextMethod, KeptText>> = {};
    for (const method of ['text', 'ocr'] as const) {
      const row = this.rows.get(`${sha256}:${method}`);
      if (row) out[method] = row;
    }
    return Promise.resolve(out);
  }
  put(sha256: string, method: TextMethod, body: string, meta: { pages: number | null; pagesRead?: number | null }): Promise<void> {
    this.rows.set(`${sha256}:${method}`, { method, body, pages: meta.pages, pagesRead: meta.pagesRead ?? null });
    return Promise.resolve();
  }
}

/** A vision model that writes which pages it was given, and counts its calls. */
function fakeVision(): LlmProvider & { calls: StructuredRequest<unknown>[] } {
  const calls: StructuredRequest<unknown>[] = [];
  return {
    name: 'openrouter',
    calls,
    generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
      calls.push(request as StructuredRequest<unknown>);
      const from = /pages (\d+)–(\d+)/.exec(request.user);
      const markdown = from ? `[Sayfa ${from[1]}] el yazısı: $E = mc^2$ … [Sayfa ${from[2]}]` : '[Sayfa 1] tahtadaki not';
      return Promise.resolve({ data: { markdown } as T, model: 'fake/vision', outputTokens: 10 });
    },
  };
}

Deno.test('pages are joined with their numbers, empty ones left out', () => {
  assertEquals(joinPages(['a  \n', '', 'b'], 3), '[Sayfa 3]\na\n\n[Sayfa 5]\nb');
  assert(!meaningful('[Sayfa 1]\n x '));
  assert(meaningful('[Sayfa 1]\n' + 'kelime '.repeat(10)));
});

Deno.test('a long PDF is split into parts of a few pages, up to the limit', async () => {
  const pdf = await makePdf(20, null);
  const all = await splitPdf(pdf, 32, 8);
  assertEquals(all.pages, 20);
  assertEquals(all.parts.map((part) => [part.firstPage, part.pageCount]), [[1, 8], [9, 8], [17, 4]]);
  const firstTen = await splitPdf(pdf, 10, 8);
  assertEquals(firstTen.parts.map((part) => [part.firstPage, part.pageCount]), [[1, 8], [9, 2]]);
  const small = await splitPdf(await makePdf(3, null), 32, 8);
  assertEquals(small.parts.length, 1);
});

Deno.test('the text layer is read page by page', async () => {
  const layer = await readTextLayer(await makePdf(2, 'Gauss law'));
  assertEquals(layer.pages.length, 2);
  assertMatch(layer.text, /\[Sayfa 1\]\nGauss law page 1/);
  assertMatch(layer.text, /\[Sayfa 2\]\nGauss law page 2/);
});

Deno.test('"el yazısı yok": the text layer is enough, no model is paid', async () => {
  const keeper = new MemoryKeeper();
  const llm = fakeVision();
  const file = { bytes: await makePdf(3, 'Electric flux through a closed surface'), mimeType: 'application/pdf', filename: 'notes.pdf' };
  const reading = await readStoredFile(keeper, file, { noHandwriting: true, allowOcr: true, llm: () => llm });
  assertEquals(reading.method, 'text');
  assertEquals(reading.scannedNow, false);
  assertEquals(reading.pages, 3);
  assertEquals(llm.calls.length, 0);
  assertEquals(reading.sha256, await sha256Hex(file.bytes));
  assert(keeper.rows.has(`${reading.sha256}:text`), 'the text layer is kept for search');
});

Deno.test('a PDF that may have handwriting is scanned once, then read from what was kept', async () => {
  const keeper = new MemoryKeeper();
  const llm = fakeVision();
  const file = { bytes: await makePdf(10, 'Lecture slides with notes'), mimeType: 'application/pdf', filename: 'hafta3.pdf' };
  const first = await readStoredFile(keeper, file, { noHandwriting: false, allowOcr: true, llm: () => llm });
  assertEquals(first.method, 'ocr');
  assertEquals(first.scannedNow, true);
  assertEquals(llm.calls.length, 2, 'ten pages: two parts of at most eight');
  assert(llm.calls.every((call) => call.files?.length === 1 && call.files[0]!.mimeType === 'application/pdf'));
  assertMatch(first.text, /\[Sayfa 1\][\s\S]*\[Sayfa 9\]/);

  const second = await readStoredFile(keeper, file, { noHandwriting: false, allowOcr: true, llm: () => llm });
  assertEquals(second.method, 'ocr');
  assertEquals(second.scannedNow, false);
  assertEquals(llm.calls.length, 2, 'nobody pays for the same pages twice');

  // Marked "el yazısı yok" afterwards: the free text layer is what is sent.
  const marked = await readStoredFile(keeper, file, { noHandwriting: true, allowOcr: true, llm: () => llm });
  assertEquals(marked.method, 'text');
});

Deno.test('a scan without a text layer is scanned even when marked "el yazısı yok"', async () => {
  const keeper = new MemoryKeeper();
  const llm = fakeVision();
  const file = { bytes: await makePdf(2, null), mimeType: 'application/pdf', filename: 'tarama.pdf' };
  const reading = await readStoredFile(keeper, file, { noHandwriting: true, allowOcr: true, llm: () => llm });
  assertEquals(reading.method, 'ocr');
  assertEquals(reading.note, 'metin katmanı yoktu; tarandı');
  assertEquals(llm.calls.length, 1);
});

Deno.test('without leave to scan, what is printed is read and the rest is said', async () => {
  const keeper = new MemoryKeeper();
  const llm = fakeVision();
  const typed = { bytes: await makePdf(2, 'Printed homework sheet'), mimeType: 'application/pdf', filename: 'odev.pdf' };
  const reading = await readStoredFile(keeper, typed, { noHandwriting: false, allowOcr: false, llm: () => llm });
  assertEquals(reading.method, 'text');
  assertMatch(reading.note ?? '', /el yazısı henüz taranmadı/);
  const scan = { bytes: await makePdf(1, null), mimeType: 'application/pdf', filename: 'scan.pdf' };
  const unread = await readStoredFile(keeper, scan, { noHandwriting: false, allowOcr: false, llm: () => llm });
  assertEquals(unread.method, 'none');
  assertEquals(llm.calls.length, 0);
});

Deno.test('a photo is transcribed once and sent as text from then on', async () => {
  const keeper = new MemoryKeeper();
  const llm = fakeVision();
  const photo = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), mimeType: 'image/jpeg', filename: 'tahta.jpg' };
  const first = await readStoredFile(keeper, photo, { noHandwriting: false, allowOcr: true, llm: () => llm });
  assertEquals(first.method, 'ocr');
  assertEquals(llm.calls[0]?.images?.length, 1);
  const again = await readStoredFile(keeper, photo, { noHandwriting: false, allowOcr: true, llm: () => llm });
  assertEquals(again.scannedNow, false);
  assertEquals(llm.calls.length, 1);
});

Deno.test('a failed scan falls back to the printed text and says why', async () => {
  const keeper = new MemoryKeeper();
  const failing: LlmProvider = {
    name: 'openrouter',
    generateStructured: () => Promise.reject(new Error('model yok')),
  };
  const file = { bytes: await makePdf(2, 'Printed text survives'), mimeType: 'application/pdf', filename: 'x.pdf' };
  const reading = await readStoredFile(keeper, file, { noHandwriting: false, allowOcr: true, llm: () => failing });
  assertEquals(reading.method, 'text');
  assertMatch(reading.note ?? '', /taranamadı \(model yok\)/);
});

Deno.test('what is kept is enough without the bytes: a scan, or the text layer of a PDF without handwriting', async () => {
  const keeper = new MemoryKeeper();
  const sha = 'a'.repeat(64);
  assertEquals(await readKept(keeper, sha, 'application/pdf', false), null, 'nothing kept: download and read');
  await keeper.put(sha, 'text', '[Sayfa 1]\n' + 'basılı metin '.repeat(10), { pages: 1 });
  assertEquals((await readKept(keeper, sha, 'application/pdf', true))?.method, 'text');
  assertEquals(await readKept(keeper, sha, 'application/pdf', false), null, 'handwriting not scanned yet');
  await keeper.put(sha, 'ocr', '[Sayfa 1]\nel yazısı', { pages: 1 });
  assertEquals((await readKept(keeper, sha, 'application/pdf', false))?.method, 'ocr');
  assertEquals((await readKept(keeper, sha, 'image/png', false))?.method, 'ocr');
});
