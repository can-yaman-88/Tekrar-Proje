import { AUTOMATION_LOG_SOURCES } from '@contracts/automation.contract';
import type {
  AutomationJobKind,
  AutomationJobStatus,
  AutomationLogLevel,
  AutomationLogSource,
  AutomationOptions,
  AutomationProgress,
  AutomationUsage,
  BuildResult,
  ExamInput,
  NoteInput,
  PromptInput,
  PromptResult,
  WorkerDefaults,
  WorkerInfo,
} from '@contracts/automation.contract';

export type {
  AutomationJobKind,
  AutomationJobStatus,
  AutomationLogLevel,
  AutomationLogSource,
  AutomationOptions,
  AutomationProgress,
  AutomationUsage,
  BuildResult,
  ExamInput,
  NoteInput,
  PromptInput,
  PromptResult,
  WorkerDefaults,
  WorkerInfo,
};

interface JobBase {
  id: string;
  status: AutomationJobStatus;
  /** 'folder': a PDF dropped into the worker's watch_folder/ (or brought there from Drive). */
  source: 'web' | 'folder';
  title: string;
  courseId: string | null;
  topicId: string | null;
  options: AutomationOptions;
  progress: AutomationProgress | null;
  error: string | null;
  workerId: string | null;
  outputAttachmentId: string | null;
  outputTexPath: string | null;
  outputLogPath: string | null;
  attempts: number;
  cancelRequested: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

/** One request to Not otomasyonu: a note to clean, an exam to write, a prompt to revise. */
export type AutomationJob =
  | (JobBase & { kind: 'note'; input: NoteInput | null; result: BuildResult | null })
  | (JobBase & { kind: 'exam'; input: ExamInput | null; result: BuildResult | null })
  | (JobBase & { kind: 'prompt'; input: PromptInput | null; result: PromptResult | null });

export type NoteJob = Extract<AutomationJob, { kind: 'note' }>;
export type ExamJob = Extract<AutomationJob, { kind: 'exam' }>;
export type PromptJob = Extract<AutomationJob, { kind: 'prompt' }>;

/** A line one of the three scripts logged. */
export interface AutomationLog {
  id: number;
  jobId: string | null;
  source: AutomationLogSource;
  level: AutomationLogLevel;
  message: string;
  /** When the script logged it, by the machine's clock. */
  at: string;
}

/** A machine running sync.py. */
export interface AutomationWorker {
  id: string;
  label: string;
  host: string | null;
  info: WorkerInfo;
  createdAt: string;
  lastSeenAt: string | null;
  /** Seconds since its last ping, by the database's clock (null: never heard from). */
  secondsAgo: number | null;
  /** It said goodbye (a clean exit). */
  stopped: boolean;
}

export interface AutomationOverview {
  workers: AutomationWorker[];
  /** The built-in prompts of the worker heard from last. */
  defaults: WorkerDefaults;
  queued: number;
  running: number;
}

export interface AutomationSettings {
  /** null: the worker's default prompt (examiner_5.py's own). */
  examPrompt: string | null;
  noteOptions: AutomationOptions;
  examOptions: AutomationOptions;
  /** The exam maker (Sınav and Sistem promptu tabs, "Sınav hazırla" links); off for notes only. */
  examEnabled: boolean;
}

export const DEFAULT_OPTIONS: AutomationOptions = { validate: false, repair: true, model: null, effort: null };

export const JOB_KIND_LABEL: Record<AutomationJobKind, string> = {
  note: 'Not temizleme',
  exam: 'Sınav',
  prompt: 'Prompt önerisi',
};

export const JOB_STATUS_LABEL: Record<AutomationJobStatus, string> = {
  queued: 'Sırada',
  running: 'Çalışıyor',
  done: 'Hazır',
  failed: 'Başarısız',
  canceled: 'İptal edildi',
};

export type StatusTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

export const JOB_STATUS_TONE: Record<AutomationJobStatus, StatusTone> = {
  queued: 'neutral',
  running: 'primary',
  done: 'success',
  failed: 'danger',
  canceled: 'neutral',
};

/** The three scripts, as the console names them. */
export const LOG_SOURCE_LABEL: Record<AutomationLogSource, string> = {
  sync: 'Köprü',
  main: 'Not',
  examiner: 'Sınav',
};

/** The scripts in the console's order. */
export const AUTOMATION_LOG_SOURCES_LIST: readonly AutomationLogSource[] = AUTOMATION_LOG_SOURCES;

export const LOG_SOURCE_FILE: Record<AutomationLogSource, string> = {
  sync: 'sync.py',
  main: 'main.py',
  examiner: 'examiner_5.py',
};

export const isActive = (job: Pick<AutomationJob, 'status'>): boolean => job.status === 'queued' || job.status === 'running';

/** A worker counts as online while it pings (every few seconds) and has not said goodbye. */
export const ONLINE_SECONDS = 25;

export function isOnline(worker: Pick<AutomationWorker, 'secondsAgo' | 'stopped'>): boolean {
  return !worker.stopped && worker.secondsAgo !== null && worker.secondsAgo <= ONLINE_SECONDS;
}

/** The kinds some online worker can run right now. */
export function runnableKinds(workers: readonly AutomationWorker[]): Set<AutomationJobKind> {
  const kinds = new Set<AutomationJobKind>();
  for (const worker of workers) {
    if (!isOnline(worker)) continue;
    for (const kind of worker.info.kinds) if (kind === 'note' || kind === 'exam' || kind === 'prompt') kinds.add(kind);
  }
  return kinds;
}

/**
 * The model a job runs with when the student chose none: the .env model the
 * worker reported (an online one first). null when no worker said.
 */
export function workerModel(workers: readonly AutomationWorker[], kind: 'note' | 'exam'): string | null {
  const ordered = [...workers.filter(isOnline), ...workers.filter((worker) => !isOnline(worker))];
  for (const worker of ordered) {
    const model = kind === 'note' ? worker.info.noteModel : worker.info.examModel;
    if (model) return model;
  }
  return null;
}

/** "3 sn önce", "4 dk önce", "2 sa önce", "3 gün önce". */
export function agoLabel(seconds: number | null): string {
  if (seconds === null) return 'hiç bağlanmadı';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} sn önce`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} dk önce`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} sa önce`;
  return `${Math.round(seconds / 86_400)} gün önce`;
}

/** "45 sn", "1 dk 24 sn", "1 sa 5 dk". */
export function durationLabel(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} sn`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes} dk ${seconds % 60} sn` : `${minutes} dk`;
  return `${Math.floor(minutes / 60)} sa ${minutes % 60} dk`;
}

const tokens = new Intl.NumberFormat('tr-TR');

/** "$0,2192 · 15.079 token" — what a job cost, when the provider said. */
export function usageLabel(usage: AutomationUsage | null | undefined): string {
  if (!usage || usage.calls === 0) return '';
  const parts: string[] = [];
  if (usage.cost !== null) parts.push(`$${usage.cost.toFixed(4).replace('.', ',')}`);
  parts.push(`${tokens.format(usage.promptTokens + usage.completionTokens)} token`);
  if (usage.calls > 1) parts.push(`${usage.calls} çağrı`);
  return parts.join(' · ');
}

/** How far a running job is, 0–1, from its "[2/3]" step line; null when it has not said yet. */
export function progressShare(progress: AutomationProgress | null): number | null {
  if (!progress?.step || !progress.total || progress.total <= 0) return null;
  // A step counts as half done while it runs.
  return Math.min(1, Math.max(0, (progress.step - 0.5) / progress.total));
}

/** Seconds since an ISO time, by this browser's clock (only for a live "çalışıyor 1:24"). */
export function elapsedSince(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const started = Date.parse(iso);
  return Number.isFinite(started) ? Math.max(0, (now - started) / 1000) : null;
}

export function clockLabel(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// ----------------------------------------------------------------------------
// Sources
// ----------------------------------------------------------------------------

/** What examiner_5.py reads, by extension. */
export const SOURCE_TYPES = { pdf: 'PDF', tex: 'LaTeX', txt: 'Metin', md: 'Markdown' } as const;
export type SourceExtension = keyof typeof SOURCE_TYPES;
export const SOURCE_EXTENSIONS = Object.keys(SOURCE_TYPES) as SourceExtension[];
export const CONTENT_TYPE: Record<SourceExtension, string> = {
  pdf: 'application/pdf',
  tex: 'text/x-tex',
  txt: 'text/plain',
  md: 'text/markdown',
};

/** The automation bucket's per-file limit. */
export const MAX_INPUT_BYTES = 50 * 1024 * 1024;
/** examiner_5.py: past this many pages a PDF should get a page range. */
export const LARGE_PDF_PAGES = 60;

export function extensionOf(name: string): SourceExtension | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return ext in SOURCE_TYPES ? (ext as SourceExtension) : null;
}

export function stripExtension(name: string): string {
  return name.replace(/\.(pdf|tex|txt|md)$/i, '').trim() || name;
}

/**
 * examiner_5.py's sayfa aralığı, checked before the job goes: "51-80, 95,
 * 100-" (an open end runs to the last page). Null when it is fine, else the
 * script's own message.
 */
export function pageRangeError(text: string): string | null {
  for (const part of text
    .replace(/;/g, ',')
    .split(',')
    .map((piece) => piece.trim())
    .filter(Boolean)) {
    const match = /^(\d+)?\s*(-)?\s*(\d+)?$/.exec(part);
    if (!match || (!match[1] && !match[3])) return `Geçersiz sayfa aralığı: '${part}' (örnek: 51-80, 95, 100-)`;
    const first = Number(match[1] ?? 1);
    const last = match[3] ? Number(match[3]) : match[2] ? null : first;
    if (first < 1 || (last !== null && last < first)) return `Geçersiz sayfa aralığı: '${part}'`;
  }
  return null;
}

// ----------------------------------------------------------------------------
// The prompt's difference, line by line (the desktop app's "Önerilen sistem
// promptu değişiklikleri").
// ----------------------------------------------------------------------------

export interface DiffLine {
  kind: 'same' | 'add' | 'remove';
  text: string;
}

/** A line diff by longest common subsequence: same, then removed before added at each change. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  // Common head and tail first: a prompt changes in a few places.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const rows = midA.length + 1;
  const cols = midB.length + 1;
  const table = new Uint32Array(rows * cols);
  const at = (i: number, j: number): number => table[i * cols + j] ?? 0;
  for (let i = midA.length - 1; i >= 0; i--) {
    for (let j = midB.length - 1; j >= 0; j--) {
      table[i * cols + j] = midA[i] === midB[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const out: DiffLine[] = a.slice(0, start).map((text) => ({ kind: 'same', text }));
  let i = 0;
  let j = 0;
  while (i < midA.length || j < midB.length) {
    const left = midA[i];
    const right = midB[j];
    if (left !== undefined && right !== undefined && left === right) {
      out.push({ kind: 'same', text: left });
      i++;
      j++;
    } else if (right !== undefined && (left === undefined || at(i, j + 1) >= at(i + 1, j))) {
      out.push({ kind: 'add', text: right });
      j++;
    } else {
      out.push({ kind: 'remove', text: left ?? '' });
      i++;
    }
  }
  // Removed lines read better before the lines that replace them.
  const ordered: DiffLine[] = [];
  let pendingAdds: DiffLine[] = [];
  for (const line of out) {
    if (line.kind === 'add') pendingAdds.push(line);
    else if (line.kind === 'remove') ordered.push(line);
    else {
      ordered.push(...pendingAdds, line);
      pendingAdds = [];
    }
  }
  ordered.push(...pendingAdds);
  for (const text of a.slice(endA)) ordered.push({ kind: 'same', text });
  return ordered;
}

export function diffCounts(lines: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === 'add') added++;
    else if (line.kind === 'remove') removed++;
  }
  return { added, removed };
}

export type DiffBlock = { kind: 'lines'; lines: DiffLine[] } | { kind: 'skipped'; count: number };

/** Unchanged runs folded away, `context` lines kept around each change. */
export function diffBlocks(lines: readonly DiffLine[], context = 2): DiffBlock[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, index) => {
    if (line.kind === 'same') return;
    for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++) keep[k] = true;
  });
  const blocks: DiffBlock[] = [];
  let skipped = 0;
  lines.forEach((line, index) => {
    if (!keep[index]) {
      skipped++;
      return;
    }
    if (skipped) {
      blocks.push({ kind: 'skipped', count: skipped });
      skipped = 0;
    }
    const last = blocks.at(-1);
    if (last?.kind === 'lines') last.lines.push(line);
    else blocks.push({ kind: 'lines', lines: [line] });
  });
  if (skipped) blocks.push({ kind: 'skipped', count: skipped });
  return blocks;
}

// ----------------------------------------------------------------------------
// Pairing
// ----------------------------------------------------------------------------

/** The lines "Çalıştırıcı bağla" hands over, for the worker's .env. */
export function envSnippet(input: { url: string; anonKey: string; token: string }): string {
  return [`TEKRAR_URL=${input.url.replace(/\/+$/, '')}`, `TEKRAR_ANON_KEY=${input.anonKey}`, `TEKRAR_WORKER_TOKEN=${input.token}`].join('\n');
}
