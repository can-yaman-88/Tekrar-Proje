import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { PDFDocument } from 'pdf-lib';
import { latexSubsetToMarkdown } from '../assistant-chat/outside/latex-subset.ts';
import { renderPdf } from '../assistant-chat/outside/pdf.ts';
import { McpToolError } from './errors.ts';
import {
  buildDocumentFileName,
  MAX_UPLOAD_BYTES,
  validateUploadInput,
} from './tools-docs.ts';

Deno.test('renderPdf produces a valid multi-page PDF with Turkish characters and MathJax formulas from LaTeX subset', async () => {
  const latex = String.raw`
\section*{Çevre, Şekil, Ğ, İ, Ö, Ş, Ü}
Carnot çevriminin verimi $\eta = 1 - \frac{T_C}{T_H}$ formülüyle hesaplanır.
\begin{equation}
  \int_{a}^{b} \frac{1}{\sqrt{x^2 + 1}}\,dx = \sum_{n=0}^{\infty} c_n
\end{equation}
\newpage
\section*{İkinci Sayfa}
Öğrencinin hata defteri maddesi: sıcaklıkları Kelvin'e çevirmeyi unutma.
`;
  const { markdown } = latexSubsetToMarkdown(latex);
  const bytes = await renderPdf({
    title: 'Termodinamik — Carnot Çevrimi Özeti',
    subtitle: 'Rondelet · Konu özeti · Carnot Çevrimi',
    markdown,
    language: 'tr',
  });

  // Verify PDF header and structure with pdf-lib
  assertEquals(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
  assert(bytes.byteLength > 2_000, `PDF unexpectedly tiny: ${bytes.byteLength} bytes`);
  const doc = await PDFDocument.load(bytes);
  assertEquals(doc.getPageCount(), 2, '\\newpage produces a second PDF page');
});

Deno.test('buildDocumentFileName follows KLASOR_YAPISI.md DERS_Konu_Tür rule with underscores', () => {
  assertEquals(
    buildDocumentFileName({
      courseCode: 'ME 202',
      topicTitle: 'Carnot Çevrimi',
      kind: 'summary',
    }),
    'ME202_Carnot_Çevrimi_Ozet',
  );
  assertEquals(
    buildDocumentFileName({
      courseCode: 'MATH 212',
      topicTitle: 'Taylor Serileri',
      kind: 'formula_sheet',
    }),
    'MATH212_Taylor_Serileri_Formul_Kagidi',
  );
  assertEquals(
    buildDocumentFileName({
      fileName: 'Fizik 2 Vize Denemesi.pdf',
      courseCode: 'PHYS 102',
    }),
    'Fizik_2_Vize_Denemesi',
  );
});

Deno.test('validateUploadInput enforces 1.5 MB byte limit, MIME allowlist and extension consistency', () => {
  // Valid text markdown
  const okMd = validateUploadInput({
    fileName: 'carnot_notu.md',
    mimeType: 'text/markdown',
    text: '# Carnot\nVerim formülü.',
  });
  assertEquals(okMd.extension, 'md');
  assertEquals(okMd.mimeType, 'text/markdown');
  assert(okMd.bytes.byteLength > 0);

  // Valid PNG base64
  const pngHeader = btoa('\x89PNG\r\n\x1a\nhello');
  const okPng = validateUploadInput({
    fileName: 'cozum.png',
    mimeType: 'image/png',
    contentBase64: pngHeader,
  });
  assertEquals(okPng.extension, 'png');
  assertEquals(okPng.textContent, null);

  // Extension/MIME mismatch rejected
  const mismatchErr = assertThrows(
    () =>
      validateUploadInput({
        fileName: 'cozum.jpg',
        mimeType: 'image/png',
        contentBase64: pngHeader,
      }),
    McpToolError,
  );
  assertEquals(mismatchErr.code, 'INVALID_PARAMS');

  // Disallowed MIME rejected
  const badMimeErr = assertThrows(
    () =>
      validateUploadInput({
        fileName: 'script.sh',
        mimeType: 'application/x-sh',
        text: '#!/bin/sh',
      }),
    McpToolError,
  );
  assertEquals(badMimeErr.code, 'INVALID_PARAMS');

  // > 1.5 MB rejected with FILE_TOO_LARGE + details.limitBytes
  const tooLargeText = 'a'.repeat(MAX_UPLOAD_BYTES + 1);
  const sizeErr = assertThrows(
    () =>
      validateUploadInput({
        fileName: 'buyuk.txt',
        mimeType: 'text/plain',
        text: tooLargeText,
      }),
    McpToolError,
  );
  assertEquals(sizeErr.code, 'FILE_TOO_LARGE');
  assertEquals(sizeErr.details?.limitBytes, MAX_UPLOAD_BYTES);

  // Providing both contentBase64 and text rejected
  const bothErr = assertThrows(
    () =>
      validateUploadInput({
        fileName: 'a.txt',
        mimeType: 'text/plain',
        text: 'hi',
        contentBase64: btoa('hi'),
      }),
    McpToolError,
  );
  assertEquals(bothErr.code, 'INVALID_PARAMS');
});
