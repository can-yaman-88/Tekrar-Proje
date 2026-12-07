// Image-capable read_file helpers (SARTNAME §3.6, KARARLAR #5):
//   - Page range parser ("1", "1-3", "1,3,5") with a strict 6-page-per-call cap
//   - Three-layer image resolution for library files:
//       Layer 1: image/png, image/jpeg, image/webp returned directly
//       Layer 2: scanned / BOOX PDFs — extracts embedded JPEG (/DCTDecode) or
//                RGB/Grayscale FlateDecode raster XObjects via pdf-lib
//       Layer 3: vector PDFs — looks up web-generated 1600px JPEG previews in
//                `<userId>/previews/<attachmentId>/p<N>.jpg` (attachments bucket)
//   - Zero external dependencies (pdf-lib + Web Streams CompressionStream/DecompressionStream)
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  type PDFObject,
} from 'pdf-lib';
import { McpToolError } from './errors.ts';

/** Maximum pages returned as MCP image blocks in a single read_file call (§3.6). */
export const MAX_READ_FILE_IMAGE_PAGES = 6;
/** Target long-edge cap in pixels for generated previews and warning thresholds (§3.6). */
export const MAX_IMAGE_LONG_EDGE_PX = 1600;
/** Safety cap per returned image block to keep JSON-RPC / base64 payloads well bounded. */
export const MAX_RETURNED_IMAGE_BYTES = 4 * 1024 * 1024;
/** Warning code returned when a vector PDF lacks cached web previews. */
export const IMAGE_UNAVAILABLE_WARNING_CODE = 'IMAGE_UNAVAILABLE_FOR_VECTOR_PDF';

/** Deterministic storage key inside the `attachments` bucket for web-rendered vector PDF previews. */
export function previewStoragePath(userId: string, attachmentId: string, page: number): string {
  return `${userId}/previews/${attachmentId}/p${page}.jpg`;
}

/**
 * Parses a 1-based page specification ("1", "1-3", "1,3,5", "2-4,6") into
 * sorted unique 1-based page numbers, enforcing `maxPages` (default 6).
 */
export function parsePageSpec(
  spec: string | undefined,
  totalPages: number | null,
  maxPages = MAX_READ_FILE_IMAGE_PAGES,
): number[] {
  const trimmed = (spec ?? '').trim();
  if (!trimmed) {
    const count = totalPages !== null ? Math.min(totalPages, maxPages) : maxPages;
    if (count <= 0) return [];
    return Array.from({ length: count }, (_, i) => i + 1);
  }

  const pageSet = new Set<number>();
  const parts = trimmed.split(',');
  for (const rawPart of parts) {
    const token = rawPart.trim();
    if (!token) {
      throw new McpToolError('INVALID_PARAMS', `Geçersiz sayfa aralığı: "${spec}". Örnek: "1-3" veya "1,3,5".`, {
        details: { field: 'pages', value: spec },
      });
    }
    const singleMatch = /^(\d+)$/.exec(token);
    if (singleMatch) {
      const page = Number(singleMatch[1]);
      if (!Number.isInteger(page) || page < 1) {
        throw new McpToolError('INVALID_PARAMS', `Sayfa numarası 1 veya daha büyük olmalıdır ("${token}").`, {
          details: { field: 'pages', value: spec },
        });
      }
      if (totalPages !== null && page > totalPages) {
        throw new McpToolError(
          'INVALID_PARAMS',
          `İstenen sayfa (${page}) belgenin sayfa sayısını (${totalPages}) aşıyor.`,
          { details: { field: 'pages', requestedPage: page, totalPages } },
        );
      }
      pageSet.add(page);
      continue;
    }

    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (!rangeMatch) {
      throw new McpToolError('INVALID_PARAMS', `Geçersiz sayfa aralığı: "${token}". Örnek: "1-3" veya "1,3,5".`, {
        details: { field: 'pages', value: spec },
      });
    }
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
      throw new McpToolError('INVALID_PARAMS', `Geçersiz sayfa aralığı: "${token}" (başlangıç ≤ bitiş ve ≥ 1 olmalı).`, {
        details: { field: 'pages', value: spec },
      });
    }
    if (totalPages !== null && end > totalPages) {
      throw new McpToolError(
        'INVALID_PARAMS',
        `İstenen sayfa aralığı (${start}-${end}) belgenin sayfa sayısını (${totalPages}) aşıyor.`,
        { details: { field: 'pages', start, end, totalPages } },
      );
    }
    if (end - start + 1 > maxPages * 4) {
      // Fast reject absurdly wide ranges like "1-99999" before expanding.
      throw new McpToolError(
        'INVALID_PARAMS',
        `Tek çağrıda en fazla ${maxPages} sayfa okunabilir (${end - start + 1} sayfa istendi); sayfaları bölerek çağır.`,
        { details: { field: 'pages', maxPages, requested: end - start + 1 } },
      );
    }
    for (let p = start; p <= end; p++) pageSet.add(p);
  }

  const pages = [...pageSet].sort((a, b) => a - b);
  if (pages.length === 0) {
    throw new McpToolError('INVALID_PARAMS', 'En az bir geçerli sayfa numarası gerekli.', {
      details: { field: 'pages', value: spec },
    });
  }
  if (pages.length > maxPages) {
    throw new McpToolError(
      'INVALID_PARAMS',
      `Tek çağrıda en fazla ${maxPages} sayfa görüntü olarak okunabilir (${pages.length} sayfa istendi); sayfaları bölerek çağır.`,
      { details: { field: 'pages', maxPages, requested: pages.length } },
    );
  }
  return pages;
}

/** Filters `[Sayfa N]` text sections to the requested pages; falls back to full text when no markers exist. */
export function filterTextByPages(text: string, pages: readonly number[]): string {
  if (pages.length === 0 || !text) return text;
  const markerRe = /^\[Sayfa\s+(\d+)\]\s*$/gm;
  const matches: { page: number; index: number }[] = [];
  let match: RegExpExecArray | null;
  while ((match = markerRe.exec(text)) !== null) {
    matches.push({ page: Number(match[1]), index: match.index });
  }
  if (matches.length === 0) return text;

  const wanted = new Set(pages);
  const slices: string[] = [];
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i]!;
    if (!wanted.has(cur.page)) continue;
    const end = i + 1 < matches.length ? matches[i + 1]!.index : text.length;
    slices.push(text.slice(cur.index, end).trim());
  }
  return slices.join('\n\n');
}

/** Reads pixel dimensions from raw PNG or JPEG bytes when available. */
export function readImageDimensions(bytes: Uint8Array, mimeType: string): { width: number; height: number } | null {
  if (mimeType === 'image/png' && bytes.length >= 24) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const width = view.getUint32(16, false);
      const height = view.getUint32(20, false);
      if (width > 0 && height > 0) return { width, height };
    }
    return null;
  }
  if (mimeType === 'image/jpeg' && bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset]!;
      offset++;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const segLen = (bytes[offset]! << 8) | bytes[offset + 1]!;
      if (segLen < 2 || offset + segLen > bytes.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && segLen >= 7) {
        const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
        const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
        if (width > 0 && height > 0) return { width, height };
      }
      offset += segLen;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Minimal zero-dep zlib + PNG encoding (for FlateDecode PDF image XObjects)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

/** Raised when an inflated stream grows past what its image could need (a deflate bomb). */
export class StreamTooLargeError extends Error {}

/** Largest raw raster decoded from a PDF (bytes): keeps one page well inside the worker's memory. */
const MAX_RAW_RASTER_BYTES = 24 * 1024 * 1024;

async function streamTransform(
  input: Uint8Array,
  transform: { readable: ReadableStream<Uint8Array>; writable: WritableStream<BufferSource> },
  maxBytes = Number.POSITIVE_INFINITY,
): Promise<Uint8Array> {
  const writer = transform.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const writeDone = writer.write(copy).then(() => writer.close());
  // Bad deflate data fails the reader first; without this the write side's
  // rejection would be unhandled and take the whole worker down.
  writeDone.catch(() => {});
  const reader = transform.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new StreamTooLargeError(`stream inflated past ${maxBytes} bytes`);
      }
    }
  }
  await writeDone;
  const result = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return result;
}

/** Inflates a zlib (PDF FlateDecode) stream, stopping with StreamTooLargeError past `maxBytes`. */
export function inflateWithLimit(contents: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  return streamTransform(contents, new DecompressionStream('deflate'), maxBytes);
}

/** Encodes 8-bit RGB or Grayscale raw pixels into a valid PNG byte buffer (zero dependencies). */
export async function encodeRawPixelsToPng(input: {
  width: number;
  height: number;
  channels: 1 | 3;
  pixels: Uint8Array;
  alreadyFiltered?: boolean;
}): Promise<Uint8Array> {
  const { width, height, channels, pixels, alreadyFiltered } = input;
  const rowBytes = width * channels;
  let scanlines: Uint8Array;
  if (alreadyFiltered) {
    scanlines = pixels;
  } else {
    scanlines = new Uint8Array(height * (1 + rowBytes));
    for (let y = 0; y < height; y++) {
      const dst = y * (1 + rowBytes);
      scanlines[dst] = 0; // PNG filter type 0 (None)
      scanlines.set(pixels.subarray(y * rowBytes, (y + 1) * rowBytes), dst + 1);
    }
  }
  const compressed = await streamTransform(scanlines, new CompressionStream('deflate'));
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = channels === 3 ? 2 : 0; // 2 = Truecolor RGB, 0 = Grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const chunks = [sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', compressed), pngChunk('IEND', new Uint8Array(0))];
  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Layer 2: Extract embedded raster images (JPEG / Flate RGB-Gray) from PDF pages
// ---------------------------------------------------------------------------
export interface ExtractedPdfPageImage {
  page: number;
  mimeType: 'image/jpeg' | 'image/png';
  bytes: Uint8Array;
  width: number | null;
  height: number | null;
}

export interface PdfImageExtractionResult {
  totalPages: number;
  /** Pages where an embedded raster image stream was extracted (Layer 2). */
  extracted: ExtractedPdfPageImage[];
  /** Requested pages that had no extractable embedded raster image (vector pages → Layer 3). */
  missingPages: number[];
}

function pdfFilterNames(doc: PDFDocument, dict: PDFDict): string[] {
  const raw = dict.get(PDFName.of('Filter'));
  const resolved = raw ? doc.context.lookup(raw) : undefined;
  if (resolved instanceof PDFName) return [resolved.decodeText()];
  if (resolved instanceof PDFArray) {
    const names: string[] = [];
    for (let i = 0; i < resolved.size(); i++) {
      const item = doc.context.lookup(resolved.get(i));
      if (item instanceof PDFName) names.push(item.decodeText());
    }
    return names;
  }
  return [];
}

function pdfInt(doc: PDFDocument, dict: PDFDict, key: string): number | null {
  const raw = dict.get(PDFName.of(key));
  const resolved = raw ? doc.context.lookup(raw) : undefined;
  return resolved instanceof PDFNumber ? resolved.asNumber() : null;
}

function pdfColorSpaceChannels(doc: PDFDocument, dict: PDFDict): 1 | 3 | null {
  const raw = dict.get(PDFName.of('ColorSpace'));
  const resolved = raw ? doc.context.lookup(raw) : undefined;
  if (resolved instanceof PDFName) {
    const name = resolved.decodeText();
    if (name === 'DeviceRGB' || name === 'CalRGB') return 3;
    if (name === 'DeviceGray' || name === 'CalGray') return 1;
  }
  if (resolved instanceof PDFArray && resolved.size() >= 1) {
    const head = doc.context.lookup(resolved.get(0));
    if (head instanceof PDFName) {
      const name = head.decodeText();
      if (name === 'ICCBased' && resolved.size() >= 2) {
        const iccStream = doc.context.lookup(resolved.get(1));
        if (iccStream instanceof PDFRawStream) {
          const n = pdfInt(doc, iccStream.dict, 'N');
          if (n === 3 || n === 1) return n;
        }
      }
      if (name === 'CalRGB') return 3;
      if (name === 'CalGray') return 1;
    }
  }
  return null;
}

interface CandidateImageStream {
  stream: PDFRawStream;
  width: number;
  height: number;
  score: number;
}

function collectImageStreams(
  doc: PDFDocument,
  resources: PDFObject | undefined,
  depth: number,
  out: CandidateImageStream[],
  seen: Set<PDFObject>,
): void {
  if (!resources || depth > 2) return;
  const resDict = doc.context.lookup(resources);
  if (!(resDict instanceof PDFDict) || seen.has(resDict)) return;
  seen.add(resDict);

  const rawXObj = resDict.get(PDFName.of('XObject'));
  const xObjDict = rawXObj ? doc.context.lookup(rawXObj) : undefined;
  if (!(xObjDict instanceof PDFDict)) return;

  for (const [, value] of xObjDict.entries()) {
    const obj = doc.context.lookup(value);
    if (!(obj instanceof PDFRawStream) || seen.has(obj)) continue;
    seen.add(obj);

    const rawSubtype = obj.dict.get(PDFName.of('Subtype'));
    const subtype = rawSubtype ? doc.context.lookup(rawSubtype) : undefined;
    if (subtype instanceof PDFName && subtype.decodeText() === 'Image') {
      // Skip soft masks / stencil masks (ImageMask: true).
      const imageMask = obj.dict.get(PDFName.of('ImageMask'));
      if (imageMask && String(imageMask) === 'true') continue;
      const width = pdfInt(doc, obj.dict, 'Width') ?? 0;
      const height = pdfInt(doc, obj.dict, 'Height') ?? 0;
      const score = width > 0 && height > 0 ? width * height : obj.contents.byteLength;
      out.push({ stream: obj, width, height, score });
    } else if (subtype instanceof PDFName && subtype.decodeText() === 'Form') {
      collectImageStreams(doc, obj.dict.get(PDFName.of('Resources')), depth + 1, out, seen);
    }
  }
}

async function decodeImageStream(
  doc: PDFDocument,
  candidate: CandidateImageStream,
): Promise<{ mimeType: 'image/jpeg' | 'image/png'; bytes: Uint8Array; width: number | null; height: number | null } | null> {
  const { stream, width, height } = candidate;
  const filters = pdfFilterNames(doc, stream.dict);
  const contents = stream.contents;

  if (filters.length === 1 && filters[0] === 'DCTDecode') {
    if (contents.byteLength >= 4 && contents[0] === 0xff && contents[1] === 0xd8) {
      const dims = readImageDimensions(contents, 'image/jpeg');
      return {
        mimeType: 'image/jpeg',
        bytes: contents,
        width: width > 0 ? width : (dims?.width ?? null),
        height: height > 0 ? height : (dims?.height ?? null),
      };
    }
    return null;
  }

  if (filters.length === 2 && filters[0] === 'FlateDecode' && filters[1] === 'DCTDecode') {
    try {
      const inflated = await inflateWithLimit(contents, MAX_RETURNED_IMAGE_BYTES);
      if (inflated.byteLength >= 4 && inflated[0] === 0xff && inflated[1] === 0xd8) {
        const dims = readImageDimensions(inflated, 'image/jpeg');
        return {
          mimeType: 'image/jpeg',
          bytes: inflated,
          width: width > 0 ? width : (dims?.width ?? null),
          height: height > 0 ? height : (dims?.height ?? null),
        };
      }
    } catch {
      return null;
    }
  }

  if (filters.length === 1 && filters[0] === 'FlateDecode' && width > 0 && height > 0) {
    const bpc = pdfInt(doc, stream.dict, 'BitsPerComponent') ?? 8;
    const channels = pdfColorSpaceChannels(doc, stream.dict);
    if (bpc !== 8 || channels === null) return null;
    // Skip huge uncompressed rasters; the stream may not inflate past what its
    // declared size needs (a hostile or broken PDF could otherwise fill memory).
    const plainLen = width * height * channels;
    const filteredLen = height * (1 + width * channels);
    if (filteredLen > MAX_RAW_RASTER_BYTES) return null;
    try {
      const raw = await inflateWithLimit(contents, filteredLen);
      if (raw.byteLength === plainLen) {
        const png = await encodeRawPixelsToPng({ width, height, channels, pixels: raw, alreadyFiltered: false });
        return { mimeType: 'image/png', bytes: png, width, height };
      }
      if (raw.byteLength === filteredLen) {
        const png = await encodeRawPixelsToPng({ width, height, channels, pixels: raw, alreadyFiltered: true });
        return { mimeType: 'image/png', bytes: png, width, height };
      }
    } catch {
      return null;
    }
  }

  return null;
}

/** Returns the total number of pages in a PDF buffer. */
export async function pdfPageCount(pdfBytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  return doc.getPageCount();
}

/**
 * Inspects requested 1-based pages of a PDF and extracts the primary embedded
 * raster image stream (JPEG / PNG-compatible FlateDecode) from each scanned page.
 * Vector-only pages are returned in `missingPages` so Layer 3 previews or text fallback run.
 */
export async function extractPdfPageImages(
  pdfBytes: Uint8Array,
  pageNumbers: readonly number[],
): Promise<PdfImageExtractionResult> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  const totalPages = doc.getPageCount();
  const extracted: ExtractedPdfPageImage[] = [];
  const missingPages: number[] = [];

  for (const pageNumber of pageNumbers) {
    if (pageNumber < 1 || pageNumber > totalPages) {
      missingPages.push(pageNumber);
      continue;
    }
    const page = doc.getPage(pageNumber - 1);
    const candidates: CandidateImageStream[] = [];
    collectImageStreams(doc, page.node.Resources(), 0, candidates, new Set());
    candidates.sort((a, b) => b.score - a.score);

    let found: ExtractedPdfPageImage | null = null;
    for (const candidate of candidates) {
      const decoded = await decodeImageStream(doc, candidate);
      if (decoded && decoded.bytes.byteLength <= MAX_RETURNED_IMAGE_BYTES) {
        found = { page: pageNumber, ...decoded };
        break;
      }
    }
    if (found) extracted.push(found);
    else missingPages.push(pageNumber);
  }

  return { totalPages, extracted, missingPages };
}
