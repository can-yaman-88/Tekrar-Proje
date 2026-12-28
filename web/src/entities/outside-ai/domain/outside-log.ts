import type { AssistantCard } from '@contracts/assistant.contract';
import type { IsoDate } from '@contracts/enums.contract';
import { APP } from '@domain/app-name';
import { addDays, localDateOf } from '@shared/lib/date';
import { isFresh } from './outside-ai';

/**
 * The Dış Asistan log: what outside AIs (Claude, ChatGPT, ...) did in Tekrar,
 * one entry per tool call, written for the student and not for a developer.
 *
 * The server writes a row when a call starts ("running") and another when it
 * ends ("done" / "failed"); both carry the same call id. Older rows (from
 * before the log existed) have no call id and stand alone.
 */

export type OutsideLogStatus = 'running' | 'done' | 'failed';

/** One row of mcp_live_events, as the page reads it. */
export interface OutsideLogRow {
  id: number;
  threadId: string | null;
  messageId: string | null;
  connectionId: string | null;
  client: string;
  label: string;
  status: OutsideLogStatus;
  invalidate: string[];
  canvas: string | null;
  callId: string | null;
  tool: string | null;
  sessionId: string | null;
  detail: string | null;
  cardCount: number;
  durationMs: number | null;
  readAt: string | null;
  pinnedAt: string | null;
  createdAt: string;
}

/** What kind of thing a call did, for the icon and the "only changes" switch. */
export type OutsideToolKind = 'read' | 'plan' | 'create' | 'change' | 'question' | 'session' | 'mas';

interface ToolInfo {
  title: string;
  kind: OutsideToolKind;
}

/** Every tool of Tekrar's MCP server, by its Turkish title (as the server's annotations name it). */
const TOOLS: Record<string, ToolInfo> = {
  agent_files_archive: { title: 'Çalışma dosyalarını arşivledi', kind: 'change' },
  agent_files_edit: { title: 'Çalışma dosyasını düzenledi', kind: 'change' },
  agent_files_list: { title: 'Çalışma dosyalarına baktı', kind: 'read' },
  agent_files_read: { title: 'Çalışma dosyasını okudu', kind: 'read' },
  agent_files_write: { title: 'Çalışma dosyası yazdı', kind: 'create' },
  apply_school_updates: { title: 'Okul güncellemesini uyguladı', kind: 'change' },
  ask_student: { title: 'Sana soru bıraktı', kind: 'question' },
  begin_session: { title: 'Oturumu başlattı', kind: 'session' },
  calendar_sync: { title: 'Google Takvim ile eşitledi', kind: 'change' },
  change_tasks: { title: 'Görevleri değiştirdi', kind: 'plan' },
  changes_since: { title: 'Son değişikliklere baktı', kind: 'read' },
  checkin: { title: 'Günlük değerlendirme yaptı', kind: 'change' },
  compile_exam_pack: { title: 'Sınav paketi derledi', kind: 'create' },
  create_flashcards: { title: 'Kart taslakları hazırladı', kind: 'create' },
  create_note: { title: 'Not oluşturdu', kind: 'create' },
  create_quiz: { title: 'Canlı sınav hazırladı', kind: 'create' },
  create_study_material: { title: 'Çalışma belgesi hazırladı', kind: 'create' },
  daily_note: { title: 'Günlük nota yazdı', kind: 'change' },
  dismiss_school_updates: { title: 'Okul güncellemesini yoksaydı', kind: 'change' },
  edit_study_session: { title: 'Çalışma kaydını düzeltti', kind: 'change' },
  export_pattern_sheet: { title: 'Örüntü kâğıdı üretti', kind: 'create' },
  feynman_review: { title: 'Feynman kontrolü yaptı', kind: 'create' },
  get_board: { title: 'Claude panosunu okudu', kind: 'read' },
  get_quiz_result: { title: 'Sınav sonucuna baktı', kind: 'read' },
  get_state: { title: 'Durumuna baktı', kind: 'read' },
  get_topic_briefing: { title: 'Konu brifingini okudu', kind: 'read' },
  index_questions: { title: 'Geçmiş sınav sorularını dizinledi', kind: 'change' },
  list_cards: { title: 'Kartlarına baktı', kind: 'read' },
  list_handoffs: { title: 'Devir kuyruğuna baktı', kind: 'read' },
  list_mistakes: { title: 'Hata defterine baktı', kind: 'read' },
  list_notes: { title: 'Notlarına baktı', kind: 'read' },
  list_past_questions: { title: 'Geçmiş sınav sorularına baktı', kind: 'read' },
  list_patterns: { title: 'Örüntülere baktı', kind: 'read' },
  list_pending_cards: { title: 'Bekleyen onaylara baktı', kind: 'read' },
  list_school_updates: { title: 'Okul güncellemelerine baktı', kind: 'read' },
  list_student_answers: { title: 'Cevaplarına baktı', kind: 'read' },
  list_study_sessions: { title: 'Çalışma kayıtlarına baktı', kind: 'read' },
  log_study_time: { title: 'Çalışma süresi kaydetti', kind: 'change' },
  manage_cards: { title: 'Kartları düzenledi', kind: 'change' },
  manage_courses: { title: 'Dersleri düzenledi', kind: 'change' },
  manage_exams: { title: 'Sınavları düzenledi', kind: 'change' },
  manage_notes: { title: 'Notları düzenledi', kind: 'change' },
  manage_patterns: { title: 'Örüntüleri düzenledi', kind: 'change' },
  manage_schedule: { title: 'Ders programını düzenledi', kind: 'change' },
  manage_topics: { title: 'Konuları düzenledi', kind: 'change' },
  mas_change_tasks: { title: 'MAS görevlerini değiştirdi', kind: 'mas' },
  mas_day: { title: 'Gününü yazdı', kind: 'mas' },
  mas_get_day: { title: 'Gününe baktı', kind: 'read' },
  mas_get_state: { title: 'MAS durumuna baktı', kind: 'read' },
  mas_list_radar: { title: 'Gmail radarına baktı', kind: 'read' },
  mas_list_tasks: { title: 'MAS görevlerine baktı', kind: 'read' },
  mas_manage_links: { title: 'Proje bağlantılarını düzenledi', kind: 'mas' },
  mas_manage_pages: { title: 'Proje sayfalarını düzenledi', kind: 'mas' },
  mas_manage_projects: { title: 'Projeleri düzenledi', kind: 'mas' },
  mas_manage_radar: { title: 'Gmail radarını düzenledi', kind: 'mas' },
  mas_manage_routines: { title: 'Rutinleri düzenledi', kind: 'mas' },
  mas_plan_goals: { title: 'Aylık hedefleri planladı', kind: 'mas' },
  mas_project_notes: { title: 'Proje notlarına yazdı', kind: 'mas' },
  mas_read_project: { title: 'Bir projeyi açtı', kind: 'read' },
  mas_timer: { title: 'MAS sayacını kullandı', kind: 'mas' },
  open_handoff: { title: 'Devrettiğin soruyu açtı', kind: 'session' },
  post_message: { title: `${APP.to} mesaj yazdı`, kind: 'question' },
  press_card_button: { title: 'Bir kartın düğmesine bastı', kind: 'plan' },
  preview_plan: { title: 'Plan önerdi', kind: 'plan' },
  publish_research_report: { title: 'Araştırma raporu yayımladı', kind: 'create' },
  quiz_to_mistake_book: { title: 'Yanlışları hata defterine aldı', kind: 'change' },
  read_document: { title: 'Bir belgeyi okudu', kind: 'read' },
  read_file: { title: 'Bir dosyayı okudu', kind: 'read' },
  read_note: { title: 'Bir notu okudu', kind: 'read' },
  read_telemetry: { title: 'İlerleme ölçümlerine baktı', kind: 'read' },
  record_attempt: { title: 'Deneme sonucu kaydetti', kind: 'change' },
  record_task_results: { title: 'Görev sonucu kaydetti', kind: 'plan' },
  render_document: { title: 'PDF belge üretti', kind: 'create' },
  save_document: { title: 'PDF olarak kaydetti', kind: 'create' },
  scan_file: { title: 'Bir dosyayı taradı', kind: 'change' },
  search: { title: `${APP.at} arama yaptı`, kind: 'read' },
  set_board: { title: 'Claude panosunu güncelledi', kind: 'change' },
  set_course_rubric: { title: 'Hoca kriterlerini kaydetti', kind: 'change' },
  set_exam_scope: { title: 'Sınav kapsamını yazdı', kind: 'plan' },
  set_quiz_settings: { title: 'Sınav tercihlerini değiştirdi', kind: 'change' },
  set_term_week: { title: 'Dönem haftasını ayarladı', kind: 'plan' },
  set_topic_briefing: { title: 'Konu brifingi yazdı', kind: 'change' },
  submit_quiz_answers: { title: 'Sınavı puanladı', kind: 'change' },
  sync_school_updates: { title: 'Okulu taradı', kind: 'change' },
  tag_files: { title: 'Dosyaları etiketledi', kind: 'change' },
  update_handoff: { title: 'Devri güncelledi', kind: 'session' },
  update_memories: { title: 'Asistan hafızasını güncelledi', kind: 'change' },
  update_mistake_book: { title: 'Hata defterini güncelledi', kind: 'change' },
  update_note: { title: 'Bir notu düzenledi', kind: 'change' },
  update_standing_rules: { title: 'Kalıcı plan kurallarını değiştirdi', kind: 'plan' },
  upload_file: { title: 'Dosya yükledi', kind: 'create' },
};

export const OUTSIDE_TOOL_KIND_LABEL: Record<OutsideToolKind, string> = {
  read: 'Okuma',
  plan: 'Plan ve görevler',
  create: 'Yeni içerik',
  change: 'Değişiklik',
  question: 'Soru ve mesaj',
  session: 'Oturum',
  mas: 'MAS',
};

/** The title and kind of a tool; an unknown tool reads as a change, never silently as a read. */
export function toolInfo(tool: string | null): ToolInfo | null {
  if (!tool) return null;
  return TOOLS[tool] ?? { title: tool.replace(/_/g, ' '), kind: 'change' };
}

/** One tool call of an outside AI: its running and finished rows taken together. */
export interface OutsideLogEntry {
  /** call:<id> for a call, row:<id> for an older line without one. */
  key: string;
  rowIds: number[];
  callId: string | null;
  threadId: string | null;
  messageId: string | null;
  connectionId: string | null;
  client: string;
  /** The line the server wrote ("Plan önizlemesi: bu hafta"). */
  label: string;
  /** A plain-Turkish name for what was done ("Plan önerdi"), or null for an older line. */
  action: string | null;
  kind: OutsideToolKind;
  tool: string | null;
  status: OutsideLogStatus;
  sessionId: string | null;
  detail: string | null;
  cardCount: number;
  durationMs: number | null;
  /** Whether the call changed anything the student sees (beyond the conversation list). */
  changed: boolean;
  /** The screens it changed, by query family ("tasks", "exams"…). */
  screens: string[];
  canvas: string | null;
  startedAt: string;
  endedAt: string | null;
  read: boolean;
  pinned: boolean;
}

const statusRank: Record<OutsideLogStatus, number> = { running: 0, done: 1, failed: 2 };

/** Turns the rows into entries, one per call, newest first. */
export function collapseLog(rows: readonly OutsideLogRow[]): OutsideLogEntry[] {
  const groups = new Map<string, OutsideLogRow[]>();
  for (const row of rows) {
    const key = row.callId ? `call:${row.callId}` : `row:${row.id}`;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const entries: OutsideLogEntry[] = [];
  for (const [key, list] of groups) {
    const ordered = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
    const first = ordered[0];
    if (!first) continue;
    // The finished row says the most; a failed one outranks a done one.
    const last = ordered.reduce((best, row) =>
      statusRank[row.status] > statusRank[best.status] || (row.status === best.status && row.id > best.id) ? row : best,
    );
    const info = toolInfo(last.tool ?? first.tool);
    const families = new Set(ordered.flatMap((row) => row.invalidate));
    families.delete('threads');
    entries.push({
      key,
      rowIds: ordered.map((row) => row.id),
      callId: first.callId,
      threadId: last.threadId ?? first.threadId,
      messageId: last.messageId ?? first.messageId,
      connectionId: last.connectionId ?? first.connectionId,
      client: last.client,
      label: last.label,
      action: info?.title ?? null,
      kind: info?.kind ?? (families.size > 0 ? 'change' : 'read'),
      tool: last.tool ?? first.tool,
      status: last.status,
      sessionId: last.sessionId ?? first.sessionId,
      detail: last.detail,
      cardCount: Math.max(...ordered.map((row) => row.cardCount)),
      durationMs: last.durationMs,
      changed: families.size > 0 || ordered.some((row) => row.cardCount > 0) || (info !== null && info.kind !== 'read'),
      screens: [...families],
      canvas: last.canvas ?? first.canvas,
      startedAt: first.createdAt,
      endedAt: last.status === 'running' ? null : last.createdAt,
      read: ordered.every((row) => row.readAt !== null),
      pinned: ordered.some((row) => row.pinnedAt !== null),
    });
  }
  return entries.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

// ---------------------------------------------------------------------------
// Filters, sorting, grouping
// ---------------------------------------------------------------------------

export type OutsideLogRange = 'today' | 'yesterday' | 'week' | 'month' | 'all';
export type OutsideLogStatusFilter = 'all' | 'done' | 'failed' | 'running';
export type OutsideLogSort = 'newest' | 'oldest' | 'longest';
export type OutsideLogGrouping = 'conversation' | 'day' | 'none';

export interface OutsideLogFilter {
  range: OutsideLogRange;
  status: OutsideLogStatusFilter;
  /** A client name, or null for every AI. */
  client: string | null;
  /** A kind, or null for every kind. */
  kind: OutsideToolKind | null;
  onlyChanges: boolean;
  onlyUnread: boolean;
  search: string;
}

export const DEFAULT_LOG_FILTER: OutsideLogFilter = {
  range: 'week',
  status: 'all',
  client: null,
  kind: null,
  onlyChanges: false,
  onlyUnread: false,
  search: '',
};

export const LOG_RANGE_LABEL: Record<OutsideLogRange, string> = {
  today: 'Bugün',
  yesterday: 'Dün',
  week: 'Son 7 gün',
  month: 'Son 30 gün',
  all: 'Tümü',
};

/** Lowercases Turkish text so "İ" and "I" match as a Turkish reader expects. */
const fold = (text: string): string => text.toLocaleLowerCase('tr-TR');

function inRange(day: IsoDate, range: OutsideLogRange, today: IsoDate): boolean {
  switch (range) {
    case 'today':
      return day === today;
    case 'yesterday':
      return day === addDays(today, -1);
    case 'week':
      return day >= addDays(today, -6);
    case 'month':
      return day >= addDays(today, -29);
    case 'all':
      return true;
  }
}

/** The entries a filter keeps. Pinned entries are kept whatever the range, so a pin never hides itself. */
export function filterLog(entries: readonly OutsideLogEntry[], filter: OutsideLogFilter, today: IsoDate): OutsideLogEntry[] {
  const needle = fold(filter.search.trim());
  return entries.filter((entry) => {
    if (!entry.pinned && !inRange(localDateOf(entry.startedAt), filter.range, today)) return false;
    if (filter.status !== 'all' && entry.status !== filter.status) return false;
    if (filter.client && entry.client !== filter.client) return false;
    if (filter.kind && entry.kind !== filter.kind) return false;
    if (filter.onlyChanges && !entry.changed) return false;
    if (filter.onlyUnread && entry.read) return false;
    if (needle) {
      const haystack = fold([entry.action ?? '', entry.label, entry.detail ?? '', entry.client].join(' '));
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

/** Sorts entries; pinned ones always come first. */
export function sortLog(entries: readonly OutsideLogEntry[], sort: OutsideLogSort): OutsideLogEntry[] {
  const compare = (a: OutsideLogEntry, b: OutsideLogEntry): number => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (sort === 'oldest') return a.startedAt.localeCompare(b.startedAt);
    if (sort === 'longest') return (b.durationMs ?? -1) - (a.durationMs ?? -1) || b.startedAt.localeCompare(a.startedAt);
    return b.startedAt.localeCompare(a.startedAt);
  };
  return [...entries].sort(compare);
}

export interface OutsideLogGroup {
  key: string;
  title: string;
  subtitle: string | null;
  entries: OutsideLogEntry[];
  /** The conversation in Tekrar the group's calls wrote to, when there is one. */
  threadId: string | null;
  /** The AI's own chat the group is, when it is one. */
  sessionId: string | null;
  /** The first answer the group's calls wrote, where the student starts reading it. */
  messageId: string | null;
}

/** The earliest answer among some calls: where one chat begins in the AI's long record. */
function firstMessageOf(entries: readonly OutsideLogEntry[]): string | null {
  return entries.reduce<OutsideLogEntry | null>(
    (first, entry) => (entry.messageId && (!first || entry.startedAt < first.startedAt) ? entry : first),
    null,
  )?.messageId ?? null;
}

/** "14 Aralık Pazartesi" in Turkish, for a day header. */
export function dayTitle(day: IsoDate, today: IsoDate): string {
  if (day === today) return 'Bugün';
  if (day === addDays(today, -1)) return 'Dün';
  const date = new Date(`${day}T12:00:00Z`);
  return date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' });
}

export function timeOf(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Groups sorted entries, keeping their order: by conversation of the outside
 * AI (its MCP session), by day, or as one list. Pinned entries get their own
 * group on top.
 */
export function groupLog(entries: readonly OutsideLogEntry[], grouping: OutsideLogGrouping, today: IsoDate): OutsideLogGroup[] {
  const pinned = entries.filter((entry) => entry.pinned);
  const rest = entries.filter((entry) => !entry.pinned);
  const groups: OutsideLogGroup[] = [];
  if (pinned.length > 0) {
    groups.push({ key: 'pinned', title: 'Sabitlenenler', subtitle: null, entries: pinned, threadId: null, sessionId: null, messageId: null });
  }
  if (grouping === 'none') {
    if (rest.length > 0) {
      groups.push({ key: 'all', title: 'Tüm işlemler', subtitle: null, entries: rest, threadId: null, sessionId: null, messageId: null });
    }
    return groups;
  }
  const byKey = new Map<string, OutsideLogGroup>();
  for (const entry of rest) {
    const key =
      grouping === 'day'
        ? `day:${localDateOf(entry.startedAt)}`
        : `session:${entry.sessionId ?? entry.threadId ?? `${entry.client}:${localDateOf(entry.startedAt)}`}`;
    let group = byKey.get(key);
    if (!group) {
      group =
        grouping === 'day'
          ? { key, title: dayTitle(localDateOf(entry.startedAt), today), subtitle: null, entries: [], threadId: null, sessionId: null, messageId: null }
          : { key, title: `${entry.client} ile konuşma`, subtitle: null, entries: [], threadId: entry.threadId, sessionId: entry.sessionId, messageId: null };
      byKey.set(key, group);
      groups.push(group);
    }
    group.entries.push(entry);
    group.threadId ??= entry.threadId;
  }
  if (grouping === 'conversation') {
    for (const group of groups) {
      if (group.key === 'pinned') continue;
      group.messageId = firstMessageOf(group.entries);
      const times = group.entries.map((entry) => entry.startedAt).sort();
      const first = times[0];
      const last = times[times.length - 1];
      if (!first || !last) continue;
      const day = dayTitle(localDateOf(first), today);
      const span = timeOf(first) === timeOf(last) ? timeOf(first) : `${timeOf(first)}–${timeOf(last)}`;
      group.subtitle = `${day} · ${span} · ${group.entries.length} işlem`;
    }
  }
  return groups;
}

/** The distinct AI names in the log, for the filter. */
export function clientsOf(entries: readonly OutsideLogEntry[]): string[] {
  return [...new Set(entries.map((entry) => entry.client))].sort((a, b) => a.localeCompare(b, 'tr'));
}

export interface OutsideLogSummary {
  total: number;
  changes: number;
  failed: number;
  unread: number;
}

export function summarizeLog(entries: readonly OutsideLogEntry[]): OutsideLogSummary {
  return {
    total: entries.length,
    changes: entries.filter((entry) => entry.changed).length,
    failed: entries.filter((entry) => entry.status === 'failed').length,
    unread: entries.filter((entry) => !entry.read).length,
  };
}

/** "1,8 sn", "2 dk 5 sn": how long a call took. */
export function durationText(ms: number | null): string | null {
  if (ms === null || ms < 0) return null;
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} sn`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  return rest > 0 ? `${minutes} dk ${rest} sn` : `${minutes} dk`;
}

/**
 * A summary as a student reads it: Markdown marks and Tekrar's handle
 * brackets taken off ("[Kb3f91a2c]" → "Kb3f91a2c"), blank lines squeezed.
 */
export function readableDetail(detail: string | null): string | null {
  if (!detail) return null;
  const text = detail
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([A-Z][0-9a-f]{8})\]/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || null;
}

// ---------------------------------------------------------------------------
// One conversation, followed live (what replaced the live canvas)
// ---------------------------------------------------------------------------

/** One outside AI conversation, read as a list of steps in the order they happened. */
export interface OutsideConversation {
  threadId: string;
  /** The one chat followed; null shows everything written into the thread. */
  sessionId: string | null;
  /** Its first answer in the thread, where reading it as a chat starts. */
  messageId: string | null;
  client: string;
  /** Its calls, oldest first, so it reads like the steps of one piece of work. */
  entries: OutsideLogEntry[];
  startedAt: string | null;
  lastAt: string | null;
  /** A call is still running. */
  running: boolean;
  summary: OutsideLogSummary;
}

/**
 * The calls of one conversation, oldest first; empty when the log holds none
 * of it yet. The chats of one AI share a thread, so a chat is the thread and
 * its session; a link without a session (an older one, a hand-off) shows the thread.
 */
export function conversationLog(entries: readonly OutsideLogEntry[], threadId: string, sessionId: string | null = null): OutsideConversation {
  const own = entries
    .filter((entry) => entry.threadId === threadId && (sessionId === null || entry.sessionId === sessionId))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const first = own[0];
  const last = own[own.length - 1];
  return {
    threadId,
    sessionId,
    messageId: firstMessageOf(own),
    client: last?.client ?? 'Dış yapay zekâ',
    entries: own,
    startedAt: first?.startedAt ?? null,
    lastAt: last ? (last.endedAt ?? last.startedAt) : null,
    running: own.some((entry) => entry.status === 'running'),
    summary: summarizeLog(own),
  };
}

/** Whether a tab that follows one chat should move on: the AI now works in another chat of its own, or another thread. */
export function movesOn(
  watching: { threadId: string; sessionId: string | null },
  event: { threadId: string; sessionId: string | null },
): boolean {
  if (watching.threadId !== event.threadId) return true;
  return watching.sessionId !== null && event.sessionId !== null && watching.sessionId !== event.sessionId;
}

/** Where to see what a call opened on the canvas: its document or quiz page. */
export function canvasTarget(entry: Pick<OutsideLogEntry, 'canvas' | 'messageId'>): { kind: 'document' | 'quiz'; label: string } | null {
  if (!entry.canvas || !entry.messageId) return null;
  if (entry.canvas === 'quiz') return { kind: 'quiz', label: 'Sınavı aç' };
  if (entry.canvas === 'material') return { kind: 'document', label: 'Belgeyi aç' };
  if (entry.canvas === 'research_report') return { kind: 'document', label: 'Raporu aç' };
  return null;
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const csvCell = (value: string): string => (/[",\n;]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

const STATUS_TEXT: Record<OutsideLogStatus, string> = { running: 'Sürüyor', done: 'Tamamlandı', failed: 'Hata' };

/** The entries as a CSV file (Excel opens it). */
const BOM = '\uFEFF';

export function logToCsv(entries: readonly OutsideLogEntry[]): string {
  const header = ['Zaman', 'Yapay zekâ', 'İşlem', 'Satır', 'Durum', 'Süre', 'Kart', 'Özet'];
  const lines = entries.map((entry) =>
    [
      new Date(entry.startedAt).toLocaleString('tr-TR'),
      entry.client,
      entry.action ?? '',
      entry.label,
      STATUS_TEXT[entry.status],
      durationText(entry.durationMs) ?? '',
      String(entry.cardCount),
      readableDetail(entry.detail) ?? '',
    ]
      .map(csvCell)
      .join(','),
  );
  // A byte-order mark so Excel reads Turkish letters right.
  return `${BOM}${[header.join(','), ...lines].join('\n')}\n`;
}

/** The entries as a Markdown document, one bullet per call. */
export function logToMarkdown(entries: readonly OutsideLogEntry[], today: IsoDate): string {
  const lines = ['# Dış Asistan günlüğü', ''];
  let lastDay: string | null = null;
  for (const entry of [...entries].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
    const day = localDateOf(entry.startedAt);
    if (day !== lastDay) {
      lines.push('', `## ${dayTitle(day, today)}`, '');
      lastDay = day;
    }
    const head = `- ${timeOf(entry.startedAt)} · ${entry.client} · ${entry.action ?? entry.label} (${STATUS_TEXT[entry.status]})`;
    lines.push(head);
    if (entry.action && entry.label !== entry.action) lines.push(`  - ${entry.label}`);
    const detail = readableDetail(entry.detail);
    if (detail) lines.push(`  - ${detail.replace(/\n+/g, ' ')}`);
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

// ---------------------------------------------------------------------------
// Pending approvals
// ---------------------------------------------------------------------------

/** An answer of an outside AI's conversation that carries cards. */
export interface OutsideCardMessage {
  messageId: string;
  threadId: string;
  threadTitle: string;
  client: string;
  createdAt: string;
  cards: AssistantCard[];
}

export type PendingKind = 'plan' | 'changes' | 'cards' | 'mistakes';

export const PENDING_KIND_LABEL: Record<PendingKind, string> = {
  plan: 'Plan önizlemesi',
  changes: 'Değişiklik önerisi',
  cards: 'Kart taslakları',
  mistakes: 'Hata defteri önerisi',
};

/** A card still waiting for the student: apply, undo or dismiss. */
export interface PendingApproval {
  key: string;
  kind: PendingKind;
  messageId: string;
  threadId: string;
  threadTitle: string;
  client: string;
  createdAt: string;
  card: AssistantCard;
  title: string;
  /** When the preview stops being valid, if it says. */
  expiresAt: string | null;
  expired: boolean;
}

function pendingKindOf(card: AssistantCard): PendingKind | null {
  if (card.type === 'plan_diff' && card.status === 'preview') return 'plan';
  if (card.type === 'change_set' && card.status === 'proposed') return 'changes';
  if (card.type === 'card_drafts' && card.status === 'draft') return 'cards';
  if (card.type === 'mistake_proposals' && card.status === 'proposed') return 'mistakes';
  return null;
}

function titleOf(card: AssistantCard): string {
  if (card.type === 'change_set') return card.label;
  if (card.type === 'plan_diff' || card.type === 'card_drafts' || card.type === 'mistake_proposals') return card.title;
  return 'Onay bekleyen kart';
}

/** Every card still waiting for the student, newest first. */
export function pendingApprovals(messages: readonly OutsideCardMessage[], nowMs: number = Date.now()): PendingApproval[] {
  const items: PendingApproval[] = [];
  for (const message of messages) {
    for (const card of message.cards) {
      const kind = pendingKindOf(card);
      if (!kind) continue;
      const expiresAt = card.type === 'plan_diff' ? card.expiresAt : null;
      const expiresMs = expiresAt ? Date.parse(expiresAt) : Number.NaN;
      items.push({
        key: `${message.messageId}:${card.id}`,
        kind,
        messageId: message.messageId,
        threadId: message.threadId,
        threadTitle: message.threadTitle,
        client: message.client,
        createdAt: message.createdAt,
        card,
        title: titleOf(card),
        expiresAt,
        // Its own time ran out, or a week passed with no answer.
        expired: (Number.isFinite(expiresMs) && expiresMs < nowMs) || !isFresh(message.createdAt, nowMs),
      });
    }
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** "3 saat önce": a coarse age for an approval card. */
export function ageText(createdAt: string, nowMs: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((nowMs - Date.parse(createdAt)) / 60_000));
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'şimdi';
  if (minutes < 60) return `${minutes} dk önce`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} saat önce`;
  const days = Math.round(hours / 24);
  return `${days} gün önce`;
}
