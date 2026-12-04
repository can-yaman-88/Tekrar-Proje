// The files of a question, made into what the model reads.
//
//   F  dropped into the chat with this question: a photo goes as a picture,
//      as it always did; a PDF is read like a library file.
//   E  a file of the library the question points at (# in the composer, or
//      "Dosyalarımdan ekle", or "Asistana sor" on the Dosyalar page).
//
// A PDF marked "el yazısı yok" is read from its text layer, for free. Any
// other PDF, and a library photo, is read by a vision model once and the
// transcript kept by the file's fingerprint (_shared/files/file-text.ts), so
// it travels as text from then on instead of as pictures with every step.
//
// Reading happens in two passes: first everything that costs nothing (the
// text layers, the transcripts already kept), then — on the answer's first
// worker, when there is time, at most MAX_SCANS_PER_TURN files — the scans,
// as a trace line of their own the student can watch.
import { FileTextStore, type FileReading, isImageMime, isTextMime, MAX_OCR_IMAGE_BYTES, readKept, readStoredFile, toBase64 } from '../_shared/files/file-text.ts';
import type { ImagePart, LlmProvider } from '../_shared/llm/index.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { prepareAttachments } from '../daily-checkin/attachments.ts';
import type { FileSeen, PromptDocument } from './prompt.ts';
import type { ChatFile, SnapshotRepository } from './snapshot.ts';

const LIBRARY_BUCKET = 'attachments';
/** Library files read for one question; more are listed by name only. */
export const MAX_POINTED_FILES = 4;
/** New scans one answer may start. */
export const MAX_SCANS_PER_TURN = 2;

/** A file of this question, before it is read. */
interface Pending {
  prefix: 'F' | 'E';
  id: string;
  filename: string;
  mimeType: string;
  noHandwriting: boolean;
  bytes: Uint8Array;
  /** The fingerprint the library row already has (E only). */
  knownSha: string | null;
  reading: FileReading;
}

export interface PreparedFiles {
  documents: PromptDocument[];
  images: ImagePart[];
  fileSeen: Map<string, FileSeen>;
  notes: string[];
  /** Read for free but worth a scan: what the second pass may do. */
  toScan: Pending[];
  /** Everything read, for the second pass to put its scans in place of. */
  read: Pending[];
}

/** What a follow-up question carries over from the earlier question it follows. */
export interface CarriedFiles {
  /** Library files that question pointed at. */
  attachmentIds: string[];
  /** Files dropped into that question. */
  fileIds: string[];
}

export const NO_CARRY: CarriedFiles = { attachmentIds: [], fileIds: [] };

/** How far back a follow-up looks for the files it is about. */
const CARRY_LOOKBACK = 6;

/**
 * The files a follow-up question is about: those of the latest earlier
 * question (within a few) that brought any — unless this question brings
 * its own. "Özetle" with a file, then "şimdi bundan soru hazırla" without
 * one, still means that file.
 */
export function carriedFiles(
  earlierQuestions: readonly { id: string; contextRefs: readonly { kind: string; id: string }[] }[],
  earlierFiles: readonly Pick<ChatFile, 'id' | 'messageId'>[],
  own: { fileIds: readonly string[]; refs: readonly { kind: string }[] },
): CarriedFiles {
  if (own.fileIds.length > 0 || own.refs.some((ref) => ref.kind === 'attachment')) return NO_CARRY;
  for (const question of [...earlierQuestions].reverse().slice(0, CARRY_LOOKBACK)) {
    const attachmentIds = question.contextRefs.filter((ref) => ref.kind === 'attachment').map((ref) => ref.id);
    const fileIds = earlierFiles.filter((file) => file.messageId === question.id).map((file) => file.id);
    if (attachmentIds.length > 0 || fileIds.length > 0) return { attachmentIds, fileIds };
  }
  return NO_CARRY;
}

export interface ReadingDeps {
  service: TypedClient;
  user: TypedClient;
  userId: string;
  repo: SnapshotRepository;
}

interface LibraryRow {
  id: string;
  title: string;
  kind: 'file' | 'link';
  mime_type: string | null;
  storage_path: string | null;
  no_handwriting: boolean;
  content_sha256: string | null;
}

/** The library files the question points at, checked to be the student's own (RLS). */
async function pointedLibraryFiles(user: TypedClient, ids: readonly string[]): Promise<LibraryRow[]> {
  if (ids.length === 0) return [];
  const { data, error } = await user
    .from('attachments')
    .select('id, title, kind, mime_type, storage_path, no_handwriting, content_sha256')
    .in('id', [...ids]);
  if (error) {
    console.warn(JSON.stringify({ event: 'pointed_files_read_failed', message: error.message }));
    return [];
  }
  const order = new Map(ids.map((id, index) => [id, index]));
  return data.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

async function downloadLibraryFile(service: TypedClient, path: string): Promise<Uint8Array | null> {
  const { data, error } = await service.storage.from(LIBRARY_BUCKET).download(path);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

/** The library row learns its fingerprint and pages the first time it is read. */
async function rememberFingerprint(deps: ReadingDeps, file: Pending): Promise<void> {
  if (file.prefix !== 'E' || file.knownSha === file.reading.sha256) return;
  const { error } = await deps.service
    .from('attachments')
    .update({ content_sha256: file.reading.sha256, ...(file.reading.pages === null ? {} : { page_count: file.reading.pages }) })
    .eq('id', file.id)
    .eq('user_id', deps.userId);
  if (error) console.warn(JSON.stringify({ event: 'file_fingerprint_write_failed', message: error.message }));
  file.knownSha = file.reading.sha256;
}

const seenOf = (reading: FileReading): FileSeen => (reading.method === 'none' ? 'unread' : reading.method);

function noteOf(file: Pending): string | null {
  return file.reading.note ? `${file.filename}: ${file.reading.note}.` : null;
}

/** Rebuilds what the model sees from what was read. */
function assemble(read: readonly Pending[], images: ImagePart[], fileSeen: Map<string, FileSeen>, notes: string[]): Omit<PreparedFiles, 'toScan' | 'read'> {
  const documents: PromptDocument[] = [];
  for (const file of read) {
    fileSeen.set(file.id, seenOf(file.reading));
    if (file.reading.method !== 'none' && file.reading.text.trim()) {
      documents.push({ prefix: file.prefix, fileId: file.id, filename: file.filename, text: file.reading.text, read: file.reading.method });
    }
  }
  return { documents, images, fileSeen, notes };
}

/**
 * The first pass: the pictures dropped into the chat, every text layer and
 * every transcript already kept. Costs no model call.
 */
export async function readQuestionFiles(
  deps: ReadingDeps,
  chatFiles: readonly ChatFile[],
  pointedIds: readonly string[],
  carried: { chatFiles: readonly ChatFile[]; pointedIds: readonly string[] } = { chatFiles: [], pointedIds: [] },
): Promise<PreparedFiles> {
  const store = new FileTextStore(deps.service, deps.userId);
  const notes: string[] = [];
  const fileSeen = new Map<string, FileSeen>();
  const noModel = (): LlmProvider => {
    throw new Error('no model in the first pass');
  };

  // Pictures dropped into the chat go to the model as pictures, as before.
  const photos = [];
  for (const file of chatFiles.filter((row) => isImageMime(row.mimeType))) {
    const bytes = await deps.repo.download(file);
    if (bytes) photos.push({ id: file.id, filename: file.filename, mimeType: file.mimeType, bytes });
  }
  const pictures = await prepareAttachments(photos);
  for (const file of pictures.files) fileSeen.set(file.id, file.seen === 'image' ? 'image' : 'unread');
  notes.push(...pictures.notes);

  const pending: Pending[] = [];
  const read = async (base: Omit<Pending, 'reading'>): Promise<void> => {
    const reading = await readStoredFile(
      store,
      { bytes: base.bytes, mimeType: base.mimeType, filename: base.filename },
      { noHandwriting: base.noHandwriting, allowOcr: false, llm: noModel },
    );
    pending.push({ ...base, reading });
  };

  for (const file of chatFiles.filter((row) => row.mimeType === 'application/pdf')) {
    const bytes = await deps.repo.download(file);
    if (!bytes) {
      fileSeen.set(file.id, 'unread');
      notes.push(`${file.filename}: dosya okunamadı.`);
      continue;
    }
    await read({ prefix: 'F', id: file.id, filename: file.filename, mimeType: file.mimeType, noHandwriting: file.noHandwriting, bytes, knownSha: null });
  }

  /** A library file: what is kept when that is enough (no download), else its bytes, read. */
  const readLibrary = async (row: LibraryRow): Promise<boolean> => {
    const mime = row.mime_type!;
    if (row.content_sha256) {
      const kept = await readKept(store, row.content_sha256, mime, row.no_handwriting);
      if (kept) {
        pending.push({ prefix: 'E', id: row.id, filename: row.title, mimeType: mime, noHandwriting: row.no_handwriting, bytes: new Uint8Array(0), knownSha: row.content_sha256, reading: kept });
        return true;
      }
    }
    const bytes = await downloadLibraryFile(deps.service, row.storage_path!);
    if (!bytes) return false;
    await read({ prefix: 'E', id: row.id, filename: row.title, mimeType: mime, noHandwriting: row.no_handwriting, bytes, knownSha: row.content_sha256 });
    return true;
  };

  const rows = await pointedLibraryFiles(deps.user, pointedIds);
  const files = rows.filter((row) => row.kind === 'file' && row.storage_path && row.mime_type);
  for (const [index, row] of files.entries()) {
    if (index >= MAX_POINTED_FILES) {
      notes.push(`${row.title}: bir soruda en çok ${MAX_POINTED_FILES} dosya okunur; bu yalnızca adıyla listelendi.`);
      fileSeen.set(row.id, 'unread');
      continue;
    }
    const mime = row.mime_type!;
    if (mime !== 'application/pdf' && !isImageMime(mime) && !isTextMime(mime)) continue;
    if (!(await readLibrary(row))) {
      fileSeen.set(row.id, 'unread');
      notes.push(`${row.title}: dosya depoda bulunamadı.`);
    }
  }
  // Carried from an earlier question: what is kept is read again; nothing is scanned anew.
  const fresh = pending.length;
  for (const file of carried.chatFiles.filter((row) => row.mimeType === 'application/pdf')) {
    const bytes = await deps.repo.download(file);
    if (bytes) await read({ prefix: 'F', id: file.id, filename: file.filename, mimeType: file.mimeType, noHandwriting: file.noHandwriting, bytes, knownSha: null });
  }
  const carriedRows = (await pointedLibraryFiles(deps.user, carried.pointedIds.filter((id) => !pointedIds.includes(id))))
    .filter((row) => row.kind === 'file' && row.storage_path && row.mime_type)
    .slice(0, MAX_POINTED_FILES);
  for (const row of carriedRows) await readLibrary(row);
  for (const file of pending.slice(fresh)) {
    // Not worth a scan now: the earlier answer already decided; its note would only repeat.
    file.reading = { ...file.reading, wantsScan: false, note: null };
  }
  await Promise.all(pending.map((file) => rememberFingerprint(deps, file)));

  const toScan = pending.filter((file) => file.reading.wantsScan);
  for (const file of pending) {
    if (!file.reading.wantsScan) {
      const note = noteOf(file);
      if (note) notes.push(note);
    }
  }
  return { ...assemble(pending, pictures.images, fileSeen, notes), toScan, read: pending };
}

/**
 * The second pass: the files worth scanning, read by a vision model now and
 * kept. Files that still cannot be read say why; a library photo that was not
 * scanned is shown as a picture instead.
 */
export async function scanQuestionFiles(
  deps: ReadingDeps,
  prepared: PreparedFiles,
  llm: (() => LlmProvider) | null,
  reason: string | null,
): Promise<PreparedFiles> {
  const store = new FileTextStore(deps.service, deps.userId);
  const notes = [...prepared.notes];
  const images = [...prepared.images];
  const chosen = llm ? prepared.toScan.slice(0, MAX_SCANS_PER_TURN) : [];
  await Promise.all(
    chosen.map(async (file) => {
      file.reading = await readStoredFile(
        store,
        { bytes: file.bytes, mimeType: file.mimeType, filename: file.filename },
        { noHandwriting: file.noHandwriting, allowOcr: true, llm: llm! },
      );
    }),
  );
  for (const file of prepared.toScan) {
    if (!chosen.includes(file)) {
      const why = reason ?? `bir cevapta en çok ${MAX_SCANS_PER_TURN} dosya taranır`;
      file.reading = { ...file.reading, note: `taranmadı (${why}); Dosyalar sayfasındaki "Şimdi tara" ile önceden taranabilir` };
      if (file.prefix === 'E' && isImageMime(file.mimeType) && file.bytes.byteLength <= MAX_OCR_IMAGE_BYTES && images.length < 3) {
        images.push({ mimeType: file.mimeType, base64: toBase64(file.bytes) });
        file.reading = { ...file.reading, method: 'none', note: null };
        prepared.fileSeen.set(file.id, 'image');
        continue;
      }
    }
    const note = noteOf(file);
    if (note) notes.push(note);
  }
  const fileSeen = new Map(prepared.fileSeen);
  const assembled = assemble(prepared.read, images, fileSeen, notes);
  // A library photo shown as a picture stays a picture, not "unread".
  for (const [id, seen] of prepared.fileSeen) if (seen === 'image') assembled.fileSeen.set(id, 'image');
  return { ...assembled, toScan: [], read: prepared.read };
}
