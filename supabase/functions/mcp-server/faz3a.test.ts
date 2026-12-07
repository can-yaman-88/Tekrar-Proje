// Unit tests for Faz 3a (SARTNAME §3.1, §3.2, §3.3, §3.4, §3.6):
//   - BOOX PDF layout: 6 questions -> 6 question pages + end answer key, A4 & A5 sizes
//   - Answer key always relocated to the very end
//   - record_attempt totals (ME 202 Ch5: 23/34 + 25/66 = 48/100; out_of_scope; blank)
//   - weak_spots tag telemetry formatting ("S (işaret/birim): son 14 günde 5 kez")
//   - mistake book similarity, propose card schema & rendering
//   - read_file page spec limit (max 6) & PDF embedded image extraction vs vector fallback
import { assert, assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1';
import { PDFDocument, PDFName } from 'pdf-lib';
import {
  McpStudyMaterialDraftSchema,
  MistakeProposalsCardSchema,
} from '../_shared/contracts/assistant.contract.ts';
import {
  computeAttemptTotals,
  findSimilarMistakes,
  formatWeakSpotTagLines,
  matchDefaultQuestion,
} from '../_shared/domain/attempts.ts';
import {
  PDF_PAGE_DIMENSIONS,
  type PdfStructuredQuestion,
  prepareMarkdownForPdf,
  renderPdf,
} from '../assistant-chat/outside/pdf.ts';
import { McpToolError } from './errors.ts';
import {
  encodeRawPixelsToPng,
  extractPdfPageImages,
  inflateWithLimit,
  StreamTooLargeError,
  filterTextByPages,
  parsePageSpec,
  previewStoragePath,
  readImageDimensions,
} from './file-images.ts';
import { PERMANENT_CODE_SPECS } from './permanent-handles.ts';
import { renderCard } from './render.ts';

/** Minimal valid 8x8 grayscale JFIF baseline JPEG (SOI + APP0 + DQT + SOF0 + DHT + SOS + scan + EOI). */
function buildTinyJpeg(): Uint8Array {
  const bytes: number[] = [
    // SOI
    0xff, 0xd8,
    // APP0 (JFIF v1.1)
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    // DQT (table 0, 8-bit, all 8s)
    0xff, 0xdb, 0x00, 0x43, 0x00, ...Array.from({ length: 64 }, () => 0x08),
    // SOF0 (8-bit, height=8, width=8, 1 component grayscale)
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x08, 0x00, 0x08, 0x01, 0x01, 0x11, 0x00,
    // DHT DC0 (code '0' -> diff 0)
    0xff, 0xc4, 0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    // DHT AC0 (code '0' -> EOB)
    0xff, 0xc4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    // SOS (1 component)
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    // Scan data (DC=0, AC=EOB, 6 pad bits = 1)
    0x3f,
    // EOI
    0xff, 0xd9,
  ];
  return new Uint8Array(bytes);
}

// ---------------------------------------------------------------------------
// 3.1 & 3.2: BOOX layout (6 questions -> 6 pages + end answer key, A4/A5) & answer key at end
// ---------------------------------------------------------------------------
Deno.test('3.2 BOOX layout places 6 structured questions on 6 pages + separate end answer key in A4 and A5', async () => {
  const questions: PdfStructuredQuestion[] = Array.from({ length: 6 }, (_, i) => ({
    id: `Q${i + 1}`,
    points: i < 4 ? 15 : 20,
    prompt: `A closed system undergoes a polytropic process with $n = ${(1.2 + i * 0.1).toFixed(1)}$. Calculate the boundary work for problem ${i + 1}.`,
    answer: `For Q${i + 1}, $W = ${10 * (i + 1)}\\,\\text{kJ}$.`,
    rubric: [
      { step: 'State equation and sign convention', points: 5 },
      { step: 'Numerical evaluation with units', points: i < 4 ? 10 : 15 },
    ],
  }));

  const a4Bytes = await renderPdf({
    title: 'ME 202 Ch5 Mock Exam',
    subtitle: 'Tekrar · Mock exam',
    markdown: '',
    language: 'en',
    layout: 'boox',
    pageSize: 'A4',
    questions,
  });
  const a4Doc = await PDFDocument.load(a4Bytes);
  assert(a4Doc.getPageCount() >= 7, `Expected >= 7 pages (6 questions + end answer key), got ${a4Doc.getPageCount()}`);
  for (let i = 0; i < 6; i++) {
    const size = a4Doc.getPage(i).getSize();
    assertEquals(Math.round(size.width), Math.round(PDF_PAGE_DIMENSIONS.A4.width));
    assertEquals(Math.round(size.height), Math.round(PDF_PAGE_DIMENSIONS.A4.height));
  }

  const a5Bytes = await renderPdf({
    title: 'ME 202 Ch5 Mock Exam (A5)',
    subtitle: 'Tekrar · Mock exam',
    markdown: '',
    language: 'en',
    layout: 'boox',
    pageSize: 'A5',
    questions,
  });
  const a5Doc = await PDFDocument.load(a5Bytes);
  assert(a5Doc.getPageCount() >= 7, `Expected >= 7 pages in A5 BOOX, got ${a5Doc.getPageCount()}`);
  const firstA5 = a5Doc.getPage(0).getSize();
  assertEquals(Math.round(firstA5.width), Math.round(PDF_PAGE_DIMENSIONS.A5.width));
  assertEquals(Math.round(firstA5.height), Math.round(PDF_PAGE_DIMENSIONS.A5.height));
});

Deno.test('3.1 prepareMarkdownForPdf always moves inline answers and misplaced answer keys to the very end', () => {
  const inlineMd = [
    '## Sorular',
    '',
    '### Soru 1 (20 puan)',
    'İdeal gaz için izotermal işi hesapla.',
    '**Cevap:** $W = nRT \\ln(V_2/V_1)$.',
    '',
    '### Soru 2 (30 puan)',
    'Carnot verimini bulun.',
    '**Cevap:** $\\eta = 1 - T_L/T_H$.',
  ].join('\n');

  const prepared = prepareMarkdownForPdf(inlineMd, { language: 'tr', layout: 'standard' });
  const keyIdx = prepared.indexOf('## Cevap anahtarı');
  const q2Idx = prepared.indexOf('Carnot verimini bulun.');
  assert(keyIdx > q2Idx, `Answer key must appear after Q2:\n${prepared}`);
  assert(prepared.slice(0, keyIdx).includes('**Cevap:**') === false, 'Inline answer must be stripped from question body');
  assert(prepared.slice(keyIdx).includes('nRT'), 'Answer 1 must appear in end answer key');
  assert(prepared.slice(keyIdx).includes('T_L/T_H'), 'Answer 2 must appear in end answer key');

  // Misplaced answer key before later section is also moved to the end
  const misplacedMd = [
    '## Sorular',
    '1. Birinci soru',
    '',
    '## Cevap anahtarı',
    '1. Cevap bir',
    '',
    '## Ek Soru',
    '2. İkinci soru',
  ].join('\n');
  const moved = prepareMarkdownForPdf(misplacedMd, { language: 'tr', layout: 'standard' });
  assert(moved.lastIndexOf('## Cevap anahtarı') > moved.indexOf('2. İkinci soru'));
});

Deno.test('3.1 McpStudyMaterialDraftSchema accepts structured questions[] with optional unvalidated O… pattern', () => {
  const parsed = McpStudyMaterialDraftSchema.safeParse({
    title: 'ME 202 Chapter 5 Practice',
    questions: [
      {
        id: 'Q1',
        topic: 'Ka1b2c3d4',
        pattern: 'Odeadbeef',
        points: 34,
        prompt: 'Find entropy change for an ideal gas.',
        answer: '$\\Delta s = c_p \\ln(T_2/T_1) - R \\ln(P_2/P_1)$.',
        rubric: [{ step: 'Formula', points: 14 }, { step: 'Result', points: 20 }],
      },
    ],
  });
  assert(parsed.success, parsed.success ? '' : parsed.error.message);
  assertEquals(PERMANENT_CODE_SPECS.A.pendingTable, undefined);
  assertEquals(PERMANENT_CODE_SPECS.O.pendingTable, true);
});

// ---------------------------------------------------------------------------
// 3.3: record_attempt totals (ME 202 Ch5: 23/34 + 25/66 = 48/100; out_of_scope; blank) & tag telemetry
// ---------------------------------------------------------------------------
Deno.test('3.3 computeAttemptTotals computes exact ME 202 Ch5 score (23/34 + 25/66 = 48/100)', () => {
  const totals = computeAttemptTotals([
    {
      questionId: 'Q1',
      topicId: 'topic-ch5',
      patternCode: 'O11111111',
      points: 23,
      maxPoints: 34,
      status: 'partial',
      tags: ['S', 'A'],
      note: 'İşaret hatası',
    },
    {
      questionId: 'Q2',
      topicId: 'topic-ch5',
      patternCode: 'O22222222',
      points: 25,
      maxPoints: 66,
      status: 'partial',
      tags: ['M'],
      note: 'Enerji dengesinde kinetik terim eksik',
    },
  ]);

  assertEquals(totals.got, 48);
  assertEquals(totals.max, 100);
  assertEquals(totals.inScopeMax, 100);
  assertEquals(totals.percent, 48);
  assertEquals(totals.blankCount, 0);
  assertEquals(totals.outOfScopeCount, 0);
  assertEquals(totals.byTag, { C: 0, M: 1, S: 1, T: 0, A: 1 });
  assertEquals(totals.byTopic.length, 1);
  assertEquals(totals.byTopic[0]?.got, 48);
  assertEquals(totals.byPattern.length, 2);
  assertEquals(totals.mistakeCandidates.length, 2);
});

Deno.test('3.3 computeAttemptTotals deducts out_of_scope from inScopeMax and excludes blank from errors/mistakes', () => {
  const totals = computeAttemptTotals([
    { questionId: 'Q1', topicId: 'k1', points: 20, maxPoints: 25, status: 'partial', tags: ['S'] },
    { questionId: 'Q2', topicId: 'k1', points: 0, maxPoints: 25, status: 'blank', tags: ['S', 'C'], note: 'Zaman yetmedi' },
    { questionId: 'Q3', topicId: 'k2', points: 10, maxPoints: 50, status: 'out_of_scope', tags: ['C'] },
  ]);

  assertEquals(totals.got, 20);
  assertEquals(totals.max, 100);
  assertEquals(totals.inScopeMax, 50); // 100 - 50 out_of_scope
  assertEquals(totals.percent, 40); // 20 / 50
  assertEquals(totals.blankCount, 1);
  assertEquals(totals.outOfScopeCount, 1);
  // Blank & out_of_scope tags must NOT count in error telemetry!
  assertEquals(totals.byTag, { C: 0, M: 0, S: 1, T: 0, A: 0 });
  // Blank & out_of_scope must NEVER enter mistakeCandidates!
  assertEquals(totals.mistakeCandidates.map((m) => m.questionId), ['Q1']);
});

Deno.test('3.3 matchDefaultQuestion resolves exam point_table labels and formatWeakSpotTagLines formats Turkish lines', () => {
  const pt = [{ label: 'Q1', points: 34 }, { label: 'Q2', points: 66 }];
  assertEquals(matchDefaultQuestion('q1', 0, [], pt).maxPoints, 34);
  assertEquals(matchDefaultQuestion('2', 1, [], pt).maxPoints, 66);

  const lines = formatWeakSpotTagLines({ S: 5, M: 2, C: 0 }, 14);
  assertEquals(lines, [
    'S (işaret/birim): son 14 günde 5 kez',
    'M (yöntem): son 14 günde 2 kez',
  ]);
});

// ---------------------------------------------------------------------------
// 3.4: Mistake book similarity detection & propose card schema/rendering
// ---------------------------------------------------------------------------
Deno.test('3.4 findSimilarMistakes flags overlapping open and closed entries on the same topic only', () => {
  const existing = [
    { id: 'h-open', topicId: 'k1', body: 'Entropi değişiminde Q/T işaretini ters aldım', resolvedAt: null },
    { id: 'h-closed', topicId: 'k1', body: 'Birim çevirmede kPa yerine bar kullandım', resolvedAt: '2026-11-20T00:00:00Z' },
    { id: 'h-other-topic', topicId: 'k2', body: 'Entropi değişiminde Q/T işaretini ters aldım', resolvedAt: null },
  ];

  const matchOpen = findSimilarMistakes('k1', 'Entropi hesabında Q/T işaretini ters alma', existing);
  assertEquals(matchOpen.map((m) => m.id), ['h-open']);

  const matchClosed = findSimilarMistakes('k1', 'kPa yerine bar kullanarak birim çevirme hatası', existing);
  assertEquals(matchClosed.map((m) => m.id), ['h-closed']);
  assert(matchClosed[0]?.resolvedAt !== null);

  const unrelated = findSimilarMistakes('k1', 'Rankine çevriminde pompa işini ihmal ettim', existing);
  assertEquals(unrelated, []);
});

Deno.test('3.4 MistakeProposalsCardSchema validates propose card and renderCard lists items and buttons', () => {
  const card = MistakeProposalsCardSchema.parse({
    type: 'mistake_proposals',
    id: 'mistakes-1',
    status: 'proposed',
    title: 'Hata defteri önerileri',
    items: [
      {
        id: 'p1',
        kind: 'add',
        topicId: '00000000-0000-4000-8000-000000000001',
        topicTitle: 'Entropi',
        taskId: null,
        mistakeId: null,
        mistakeHandle: null,
        attemptId: null,
        body: 'Q/T işaretini ters aldım',
        correction: 'Sistemden ısı çıkıyorsa Q < 0',
        tags: ['S'],
        happenedOn: null,
        similar: ['H12345678'],
      },
      {
        id: 'p2',
        kind: 'evidence',
        topicId: '00000000-0000-4000-8000-000000000001',
        topicTitle: 'Entropi',
        taskId: null,
        mistakeId: '00000000-0000-4000-8000-000000000002',
        mistakeHandle: 'H12345678',
        mistakeBody: 'Birim çevirme hatası',
        wasResolved: true,
        attemptId: null,
        body: 'ME 202 Ch5 denemesinde tekrarladı',
        correction: null,
        tags: [],
        happenedOn: '2026-12-05',
        similar: [],
      },
    ],
    appliedIds: [],
    error: null,
  });

  const rendered = renderCard('msg-1', card);
  assert(rendered.includes('Hata defteri önerileri'));
  assert(rendered.includes('[S]'));
  assert(rendered.includes('benzer: H12345678'));
  assert(rendered.includes('yeniden açar'));
  assert(rendered.includes('press_card_button'));
});

// ---------------------------------------------------------------------------
// 3.6: read_file page limit, text page filter & PDF embedded image extraction
// ---------------------------------------------------------------------------
Deno.test('3.6 parsePageSpec enforces 6-page limit and validates ranges', () => {
  assertEquals(parsePageSpec(undefined, 10), [1, 2, 3, 4, 5, 6]);
  assertEquals(parsePageSpec(undefined, 3), [1, 2, 3]);
  assertEquals(parsePageSpec('1-3, 5', 10), [1, 2, 3, 5]);
  assertEquals(parsePageSpec('2, 2, 4-5', 10), [2, 4, 5]);

  const tooMany = assertThrows(() => parsePageSpec('1-7', 10), McpToolError);
  assertEquals(tooMany.code, 'INVALID_PARAMS');

  const outOfRange = assertThrows(() => parsePageSpec('5', 3), McpToolError);
  assertEquals(outOfRange.code, 'INVALID_PARAMS');

  const badSyntax = assertThrows(() => parsePageSpec('abc', 5), McpToolError);
  assertEquals(badSyntax.code, 'INVALID_PARAMS');

  assertEquals(previewStoragePath('u1', 'att1', 3), 'u1/previews/att1/p3.jpg');
  assertEquals(
    filterTextByPages('[Sayfa 1]\nBir\n\n[Sayfa 2]\nİki\n\n[Sayfa 3]\nÜç', [2]),
    '[Sayfa 2]\nİki',
  );
});

Deno.test('3.6 extractPdfPageImages extracts embedded JPEG and Flate PNG streams, and leaves vector PDF pages in missingPages', async () => {
  const jpeg = buildTinyJpeg();
  assertEquals(readImageDimensions(jpeg, 'image/jpeg'), { width: 8, height: 8 });

  const png = await encodeRawPixelsToPng({
    width: 4,
    height: 4,
    channels: 3,
    pixels: new Uint8Array(4 * 4 * 3).fill(180),
  });
  assertEquals(readImageDimensions(png, 'image/png'), { width: 4, height: 4 });

  // Build 2-page PDF: page 1 has embedded JPEG, page 2 has embedded PNG
  const doc = await PDFDocument.create();
  const embeddedJpg = await doc.embedJpg(jpeg);
  const p1 = doc.addPage([200, 200]);
  p1.drawImage(embeddedJpg, { x: 0, y: 0, width: 200, height: 200 });

  const embeddedPng = await doc.embedPng(png);
  const p2 = doc.addPage([200, 200]);
  p2.drawImage(embeddedPng, { x: 0, y: 0, width: 200, height: 200 });

  const pdfBytes = await doc.save();
  const res = await extractPdfPageImages(pdfBytes, [1, 2]);
  assertEquals(res.totalPages, 2);
  assertEquals(res.missingPages, []);
  assertEquals(res.extracted.length, 2);
  assertEquals(res.extracted[0]?.page, 1);
  assertEquals(res.extracted[0]?.mimeType, 'image/jpeg');
  assertEquals(res.extracted[0]?.width, 8);
  assertEquals(res.extracted[0]?.height, 8);
  assertEquals(res.extracted[1]?.page, 2);
  assertEquals(res.extracted[1]?.mimeType, 'image/png');
  assertEquals(res.extracted[1]?.width, 4);
  assertEquals(res.extracted[1]?.height, 4);

  // Pure vector PDF generated by renderPdf has no embedded raster images -> missingPages = [1]
  const vectorPdf = await renderPdf({
    title: 'Vektör Belge',
    subtitle: 'Tekrar',
    markdown: '## Başlık\n\nSadece vektör metin.',
    language: 'tr',
  });
  const vecRes = await extractPdfPageImages(vectorPdf, [1]);
  assertEquals(vecRes.extracted.length, 0);
  assertEquals(vecRes.missingPages, [1]);
});

Deno.test('3.6 extractPdfPageImages refuses a deflate bomb: the page falls back instead of filling memory', async () => {
  // A 10×10 gray image whose Flate stream inflates to 8 MB of zeros (it should hold 100 bytes).
  const zeros = new Uint8Array(8 * 1024 * 1024);
  const compressed = new Uint8Array(
    await new Response(new Blob([zeros]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer(),
  );
  assert(compressed.byteLength < 64 * 1024, `bomb should be small on disk, got ${compressed.byteLength}`);

  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 200]);
  const image = doc.context.stream(compressed, {
    Type: 'XObject',
    Subtype: 'Image',
    Width: 10,
    Height: 10,
    ColorSpace: 'DeviceGray',
    BitsPerComponent: 8,
    Filter: 'FlateDecode',
  });
  const ref = doc.context.register(image);
  page.node.setXObject(PDFName.of('Bomb'), ref);
  const pdfBytes = await doc.save();

  const res = await extractPdfPageImages(pdfBytes, [1]);
  assertEquals(res.extracted.length, 0);
  assertEquals(res.missingPages, [1]);

  // The inflate itself stops at the limit instead of reading all 8 MB.
  await assertRejects(() => inflateWithLimit(compressed, 110), StreamTooLargeError);
  assertEquals((await inflateWithLimit(compressed, zeros.byteLength)).byteLength, zeros.byteLength);
});
