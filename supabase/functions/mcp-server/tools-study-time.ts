// Study time for an outside AI: read stretches from both clocks (task_sessions
// and focus_sessions), log finished stretches via public.log_study_time, and
// edit whitelisted fields via the audited SECURITY DEFINER RPC
// public.edit_study_session (7.1, KARARLAR #2).
//
// There is deliberately no delete tool here and no direct UPDATE/DELETE on
// focus_sessions or task_sessions: table-level RLS stays locked against outside
// AI tokens, while edit_study_session records every before/after diff in
// public.study_session_edits.
import { z } from 'zod';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { APP_NAME } from '../_shared/domain/app-name.ts';
import { addDays } from '../_shared/domain/dates.ts';
import { HttpError } from '../_shared/errors.ts';
import { sanitiseForPrompt } from '../_shared/llm/guards.ts';
import { minutesLabel } from '../assistant-chat/tools/context.ts';
import { forgetStudyRecord } from '../assistant-chat/tools/telemetry.ts';
import { resolveDayParam } from './dates.ts';
import { McpToolError } from './errors.ts';
import type { CallScope } from './run.ts';
import { basePlan, dayField, handle, requestIdField, tool, type ToolDef } from './tool-def.ts';

const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const TASK_CHUNK = 500;

export type SessionSource = 'stopwatch' | 'timer' | 'entry';

const SOURCE_LABEL: Record<SessionSource, string> = {
  stopwatch: 'Kronometre',
  timer: 'Focus Timer',
  entry: 'Elle girilen',
};

const dbError = (operation: string, cause: unknown) =>
  new HttpError('internal', `Database error during ${operation}.`, { cause });

const clean = (text: string, max: number): string => sanitiseForPrompt(text, max).replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
// Timezone conversion (Intl offsets, DST-safe, no extra dependency)
// ---------------------------------------------------------------------------

/** Local calendar date (`YYYY-MM-DD`) and 24-hour clock (`HH:MM`) of a UTC timestamp in `timeZone`. */
export function localPartsIn(timestamp: string | Date, timeZone: string): { date: IsoDate; time: string } {
  const value = typeof timestamp === 'string' ? new Date(timestamp) : timestamp;
  if (Number.isNaN(value.getTime())) return { date: '1970-01-01', time: '00:00' };
  const fallback = (): { date: IsoDate; time: string } => {
    const iso = value.toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  };
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(value);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    const date = `${get('year')}-${get('month')}-${get('day')}`;
    const rawHour = Number(get('hour'));
    const minute = get('minute');
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isInteger(rawHour) && /^\d{2}$/.test(minute)) {
      return { date, time: `${String(rawHour % 24).padStart(2, '0')}:${minute}` };
    }
    return fallback();
  } catch {
    return fallback();
  }
}

function wallClockUtcMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instantMs));
  const num = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return Date.UTC(num('year'), num('month') - 1, num('day'), num('hour') % 24, num('minute'), num('second'));
}

/**
 * Converts a local calendar date (`YYYY-MM-DD`) and 24h time (`HH:MM`) in an
 * IANA timezone to the corresponding UTC `Date`, handling DST transitions via
 * `Intl` offset refinement. Unknown timezones fall back to UTC.
 */
export function localDateTimeToUtc(date: IsoDate, time: string, timeZone: string): Date {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  if (!dateMatch || !timeMatch) return new Date(Number.NaN);
  const targetWallMs = Date.UTC(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
    0,
  );
  try {
    const offsetAt = (ms: number) => wallClockUtcMs(ms, timeZone) - ms;
    const guess1 = targetWallMs - offsetAt(targetWallMs);
    const guess2 = targetWallMs - offsetAt(guess1);
    if (wallClockUtcMs(guess2, timeZone) === targetWallMs) return new Date(guess2);
    if (wallClockUtcMs(guess1, timeZone) === targetWallMs) return new Date(guess1);
    // Spring-forward gap (non-existent wall time): land immediately past the jump.
    return new Date(Math.max(guess1, guess2));
  } catch {
    return new Date(targetWallMs);
  }
}

/** Resolves start/end UTC instants for `log_study_time`. */
export function resolveStudyStart(input: {
  today: IsoDate;
  daysAhead: number;
  minutes: number;
  start?: string;
  timeZone: string;
  now?: Date;
}): { startedAt: Date; endedAt: Date } | { error: string } {
  if (input.daysAhead < 0 && !input.start) {
    return { error: 'Geçmiş günler için başlangıç saati (start, "HH:MM") gerekli.' };
  }
  if (input.start) {
    const day = addDays(input.today, input.daysAhead);
    const startedAt = localDateTimeToUtc(day, input.start, input.timeZone);
    if (Number.isNaN(startedAt.getTime())) {
      return { error: 'Başlangıç saati okunamadı: 24 saatlik "HH:MM" biçiminde olmalı.' };
    }
    return { startedAt, endedAt: new Date(startedAt.getTime() + input.minutes * 60_000) };
  }
  // Today without `start`: stretch ends now, floored to the minute so retries deduplicate cleanly.
  const endMs = Math.floor((input.now ?? new Date()).getTime() / 60_000) * 60_000;
  return { startedAt: new Date(endMs - input.minutes * 60_000), endedAt: new Date(endMs) };
}

// ---------------------------------------------------------------------------
// Formatting and RPC error mapping
// ---------------------------------------------------------------------------

export interface SubjectParts {
  courseHandle: string | null;
  courseLabel: string | null;
  topicHandle: string | null;
  topicTitle: string | null;
  taskHandle: string | null;
  taskTitle: string | null;
}

/** Formats a stretch's subject with handles, "Konu geneli", or "Konu dışı". */
export function formatSessionSubject(subject: SubjectParts): string {
  const parts: string[] = [];
  if (subject.courseHandle !== null || subject.courseLabel !== null) {
    const label = subject.courseLabel ? clean(subject.courseLabel, 80) : '?';
    parts.push(subject.courseHandle ? `[${subject.courseHandle}] ${label}` : label);
  }
  if (subject.topicHandle !== null || subject.topicTitle !== null) {
    const title = subject.topicTitle ? clean(subject.topicTitle, 100) : '?';
    parts.push(subject.topicHandle ? `[${subject.topicHandle}] ${title}` : title);
  } else if (parts.length > 0 && subject.taskHandle === null && subject.taskTitle === null) {
    parts.push('Konu geneli');
  }
  if (subject.taskHandle !== null || subject.taskTitle !== null) {
    const title = subject.taskTitle ? clean(subject.taskTitle, 120) : '?';
    parts.push(subject.taskHandle ? `[${subject.taskHandle}] ${title}` : title);
  }
  return parts.length > 0 ? parts.join(' › ') : 'Konu dışı';
}

export function sessionCodeOf(source: SessionSource, id: string): string {
  return `${source === 'stopwatch' ? 'ts' : 'fs'}:${id.slice(0, 8).toLowerCase()}`;
}

export interface ParsedSessionRef {
  source: 'focus_sessions' | 'task_sessions';
  prefixOrUuid: string;
  isFullUuid: boolean;
}

/** Parses a study session code (`fs:<8hex|uuid>` or `ts:<8hex|uuid>`). */
export function parseSessionRef(raw: string): ParsedSessionRef | null {
  const cleaned = raw.trim().replace(/^\[|\]$/g, '');
  const match = /^(fs|ts):([0-9a-f]{8}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(cleaned);
  if (!match) return null;
  const source = match[1]!.toLowerCase() === 'fs' ? 'focus_sessions' : 'task_sessions';
  const value = match[2]!.toLowerCase();
  return { source, prefixOrUuid: value, isFullUuid: value.length === 36 };
}

export function formatSessionLine(input: {
  sessionCode?: string;
  startedAt: string;
  endedAt: string | null;
  minutes: number;
  source: SessionSource;
  timeZone: string;
  subject: SubjectParts;
}): string {
  const start = localPartsIn(input.startedAt, input.timeZone);
  const endSource = input.endedAt ?? new Date(Date.parse(input.startedAt) + input.minutes * 60_000);
  const end = localPartsIn(endSource, input.timeZone);
  const codePrefix = input.sessionCode ? `[${input.sessionCode}] ` : '';
  return `${codePrefix}${start.date} ${start.time}–${end.time} | ${input.minutes} dk | ${SOURCE_LABEL[input.source]} | ${formatSessionSubject(input.subject)}`;
}

export function formatLogResult(input: {
  duplicate: boolean;
  startedAt: string;
  minutes: number;
  timeZone: string;
  subject: SubjectParts;
}): string {
  const start = localPartsIn(input.startedAt, input.timeZone);
  const end = localPartsIn(new Date(Date.parse(input.startedAt) + input.minutes * 60_000), input.timeZone);
  const prefix = input.duplicate ? 'Zaten kayıtlıydı' : 'Kaydedildi';
  return `${prefix}: ${start.date} ${start.time}–${end.time} · ${input.minutes} dk · ${formatSessionSubject(input.subject)}`;
}

/** Maps known `public.log_study_time` SQLSTATE errors to short Turkish messages; null for unexpected errors. */
export function mapLogStudyTimeError(error: { code?: string | null; message?: string | null }): string | null {
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  if (code === '42501') return 'Oturum açık değil.';
  if (code === '54000') return 'Bugün çok fazla kayıt girildi.';
  if (code === 'P0002') {
    if (msg.includes('task')) return 'Bu görev bulunamadı.';
    if (msg.includes('topic')) return 'Bu konu bulunamadı.';
    if (msg.includes('course')) return 'Bu ders bulunamadı.';
    return 'Bu ders/konu/görev bulunamadı.';
  }
  if (code === '22023') {
    if (msg.includes('minutes')) return 'Süre 1 ile 720 dakika arasında olmalı.';
    if (msg.includes('400 days') || msg.includes('ended by now')) {
      return 'Çalışma şu ana kadar bitmiş ve son 400 gün içinde başlamış olmalı (geleceğe kayıt girilemez).';
    }
    if (msg.includes('group task')) {
      return 'Grup görevinin kendi süresi olmaz; süreyi adımlarından birine kaydet.';
    }
    if (msg.includes('task is not in that')) return 'Seçilen görev bu konu ya da derse ait değil.';
    if (msg.includes('topic is not in that')) return 'Seçilen konu bu derse ait değil.';
    return 'Geçersiz çalışma kaydı bilgisi.';
  }
  return null;
}

/** Maps known `public.edit_study_session` SQLSTATE errors to short Turkish messages; null for unexpected errors. */
export function mapEditStudySessionError(error: { code?: string | null; message?: string | null }): string | null {
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  if (code === '42501') return 'Oturum açık değil.';
  if (code === 'P0002') {
    if (msg.includes('study session')) return 'Bu çalışma kaydı bulunamadı.';
    if (msg.includes('task')) return 'Bu görev bulunamadı.';
    if (msg.includes('topic')) return 'Bu konu bulunamadı.';
    if (msg.includes('course')) return 'Bu ders bulunamadı.';
    return 'İlgili kayıt bulunamadı.';
  }
  if (code === '22023') {
    if (msg.includes('at least one editable field')) return 'En az bir değiştirilecek alan verilmelidir (minutes, course, topic, task, day veya start).';
    if (msg.includes('cannot clear subject')) return 'Konuyu temizlerken (course:"none") aynı anda ders/konu/görev verilemez.';
    if (msg.includes('running stopwatch')) return 'Çalışmakta olan kronometre oturumu düzenlenemez; önce kronometreyi durdur.';
    if (msg.includes('must stay linked to a task')) return 'Kronometre kaydı bir göreve bağlı kalmalıdır; konusu tamamen silinemez.';
    if (msg.includes('provide a task to relink')) return 'Kronometre kaydının dersini/konusunu değiştirmek için yeni görev (task T…) vermelisin.';
    if (msg.includes('minutes')) return 'Süre 1 ile 720 dakika arasında olmalı.';
    if (msg.includes('400 days') || msg.includes('ended by now')) {
      return 'Çalışma şu ana kadar bitmiş ve son 400 gün içinde başlamış olmalı (geleceğe alınamaz).';
    }
    if (msg.includes('group task')) {
      return 'Grup görevinin kendi süresi olmaz; süreyi adımlarından birine bağla.';
    }
    if (msg.includes('task is not in that')) return 'Seçilen görev bu konu ya da derse ait değil.';
    if (msg.includes('topic is not in that')) return 'Seçilen konu bu derse ait değil.';
    return 'Geçersiz çalışma kaydı güncellemesi.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Queries (student's RLS client + explicit user_id filter)
// ---------------------------------------------------------------------------

async function loadPaged<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  operation: string,
  maxPages = MAX_PAGES,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const { data, error } = await fetchPage(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error) throw dbError(operation, error);
    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < PAGE_SIZE) break;
  }
  return rows;
}

async function loadTimeZone(scope: CallScope): Promise<string> {
  const { data, error } = await scope.ctx.user
    .from('profiles')
    .select('timezone')
    .eq('id', scope.ctx.userId)
    .maybeSingle();
  if (error) throw dbError('load profile timezone', error);
  return data?.timezone ?? 'UTC';
}

interface TopicRow {
  id: string;
  course_id: string;
  title: string;
}

interface TaskSessionRow {
  id: string;
  task_id: string;
  started_at: string;
  ended_at: string | null;
  minutes: number | null;
}

interface FocusSessionRow {
  id: string;
  course_id: string | null;
  topic_id: string | null;
  task_id: string | null;
  origin: string;
  started_at: string;
  ended_at: string;
  minutes: number;
}

interface MergedSession {
  id: string;
  startedAt: string;
  startedMs: number;
  endedAt: string | null;
  minutes: number;
  source: SessionSource;
  courseId: string | null;
  topicId: string | null;
  taskId: string | null;
}

const listStudySessions = tool({
  name: 'list_study_sessions',
  description:
    `List the student's individual study stretches from every clock (${APP_NAME} task stopwatch, Focus Timer, manual entries), ` +
    'newest first, with local date/time, duration, source and subject handles (D, K, T). Use read_telemetry focus for ' +
    'totals, averages and patterns; use this to inspect individual sessions.',
  input: z.object({
    days: z.number().int().min(1).max(400).default(14).describe('Calendar days back from today (inclusive); default 14, max 400.'),
    course: handle('Course handle (D…) to filter by.').optional(),
    topic: handle('Topic handle (K…) to filter by.').optional(),
    task: handle('Task handle (T…) to filter by.').optional(),
    source: z.enum(['stopwatch', 'timer', 'entry']).optional().describe(`stopwatch: ${APP_NAME} kronometresi · timer: Focus Timer · entry: Elle girilen.`),
    limit: z.number().int().min(1).max(200).default(50).describe('Sessions per page (1–200, default 50).'),
    offset: z.number().int().min(0).default(0).describe('Number of matching sessions to skip for pagination.'),
  }),
  annotations: { title: 'Çalışma kayıtlarını listele', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => basePlan(null, 'Çalışma kayıtları listelendi'),
  async run(scope, args) {
    const { user, userId, handles: known } = scope.ctx;
    const filterCourseId = args.course ? known.idOf(args.course, 'D') : null;
    if (args.course && !filterCourseId) {
      return { text: `${args.course} bilinmiyor: get_state ya da search ile dersin tutamacını al.`, isError: true };
    }
    const filterTopicId = args.topic ? known.idOf(args.topic, 'K') : null;
    if (args.topic && !filterTopicId) {
      return { text: `${args.topic} bilinmiyor: get_state ya da search ile konunun tutamacını al.`, isError: true };
    }
    const filterTaskId = args.task ? known.idOf(args.task, 'T') : null;
    if (args.task && !filterTaskId) {
      return { text: `${args.task} bilinmiyor: get_state ya da search ile görevin tutamacını al.`, isError: true };
    }

    const fromDay = addDays(scope.today, -(args.days - 1));
    // One-day UTC buffer handles timezones from UTC-12 to UTC+14.
    const querySince = `${addDays(fromDay, -1)}T00:00:00Z`;
    const wantStopwatch = !args.source || args.source === 'stopwatch';
    const wantFocus = !args.source || args.source === 'timer' || args.source === 'entry';

    const [timeZone, coursesRes, topicsData, taskRows, focusRows] = await Promise.all([
      loadTimeZone(scope),
      user.from('courses').select('id, name, code').eq('user_id', userId),
      loadPaged<TopicRow>(
        (from, to) =>
          user
            .from('topics')
            .select('id, course_id, title')
            .eq('user_id', userId)
            .order('id', { ascending: true })
            .range(from, to),
        'load topics',
        5,
      ),
      wantStopwatch
        ? loadPaged<TaskSessionRow>(
            (from, to) => {
              let q = user
                .from('task_sessions')
                .select('id, task_id, started_at, ended_at, minutes')
                .eq('user_id', userId)
                .gte('started_at', querySince)
                .not('minutes', 'is', null);
              if (filterTaskId) q = q.eq('task_id', filterTaskId);
              return q.order('started_at', { ascending: false }).order('id', { ascending: false }).range(from, to);
            },
            'load task sessions',
          )
        : Promise.resolve<TaskSessionRow[]>([]),
      wantFocus
        ? loadPaged<FocusSessionRow>(
            (from, to) => {
              let q = user
                .from('focus_sessions')
                .select('id, course_id, topic_id, task_id, origin, started_at, ended_at, minutes')
                .eq('user_id', userId)
                .gte('started_at', querySince);
              if (args.source === 'timer') q = q.eq('origin', 'timer');
              else if (args.source === 'entry') q = q.eq('origin', 'tekrar');
              if (filterCourseId) q = q.eq('course_id', filterCourseId);
              if (filterTopicId) q = q.eq('topic_id', filterTopicId);
              if (filterTaskId) q = q.eq('task_id', filterTaskId);
              return q.order('started_at', { ascending: false }).order('id', { ascending: false }).range(from, to);
            },
            'load focus sessions',
          )
        : Promise.resolve<FocusSessionRow[]>([]),
    ]);
    if (coursesRes.error) throw dbError('load courses', coursesRes.error);

    const taskIds = [
      ...new Set([
        ...taskRows.map((row) => row.task_id),
        ...focusRows.flatMap((row) => (row.task_id ? [row.task_id] : [])),
      ]),
    ];
    const taskById = new Map<string, { id: string; topic_id: string; title: string }>();
    for (let i = 0; i < taskIds.length; i += TASK_CHUNK) {
      const chunk = taskIds.slice(i, i + TASK_CHUNK);
      const { data, error } = await user
        .from('tasks')
        .select('id, topic_id, title')
        .eq('user_id', userId)
        .in('id', chunk);
      if (error) throw dbError('load tasks', error);
      for (const row of data ?? []) taskById.set(row.id, row);
    }

    const courseById = new Map((coursesRes.data ?? []).map((row) => [row.id, row.code ?? row.name]));
    const topicById = new Map(topicsData.map((row) => [row.id, row]));

    const merged: MergedSession[] = [];
    for (const row of taskRows) {
      if (row.minutes === null || row.minutes <= 0) continue;
      const localDay = localPartsIn(row.started_at, timeZone).date;
      if (localDay < fromDay || localDay > scope.today) continue;
      const task = taskById.get(row.task_id);
      const topicId = task?.topic_id ?? null;
      const topic = topicId ? topicById.get(topicId) : undefined;
      const courseId = topic?.course_id ?? null;
      merged.push({
        id: row.id,
        startedAt: row.started_at,
        startedMs: Date.parse(row.started_at),
        endedAt: row.ended_at,
        minutes: row.minutes,
        source: 'stopwatch',
        courseId,
        topicId,
        taskId: row.task_id,
      });
    }
    for (const row of focusRows) {
      if (row.minutes <= 0) continue;
      const localDay = localPartsIn(row.started_at, timeZone).date;
      if (localDay < fromDay || localDay > scope.today) continue;
      const task = row.task_id ? taskById.get(row.task_id) : undefined;
      const topicId = row.topic_id ?? task?.topic_id ?? null;
      const topic = topicId ? topicById.get(topicId) : undefined;
      const courseId = row.course_id ?? topic?.course_id ?? null;
      merged.push({
        id: row.id,
        startedAt: row.started_at,
        startedMs: Date.parse(row.started_at),
        endedAt: row.ended_at,
        minutes: row.minutes,
        source: row.origin === 'tekrar' ? 'entry' : 'timer',
        courseId,
        topicId,
        taskId: row.task_id,
      });
    }

    const filtered = merged
      .filter((item) => {
        if (filterCourseId && item.courseId !== filterCourseId) return false;
        if (filterTopicId && item.topicId !== filterTopicId) return false;
        if (filterTaskId && item.taskId !== filterTaskId) return false;
        if (args.source && item.source !== args.source) return false;
        return true;
      })
      .sort((a, b) => b.startedMs - a.startedMs || b.id.localeCompare(a.id));

    const totalCount = filtered.length;
    if (totalCount === 0) {
      return { text: `Son ${args.days} günde bu ölçütlere uyan çalışma kaydı yok.` };
    }

    const totalMinutes = filtered.reduce((sum, item) => sum + item.minutes, 0);
    const page = filtered.slice(args.offset, args.offset + args.limit);
    const lines: string[] = [
      `Son ${args.days} gün (${fromDay} – ${scope.today}): ${totalCount} oturum, toplam ${minutesLabel(totalMinutes)} (${totalMinutes} dk).`,
    ];
    const structuredSessions: Record<string, unknown>[] = [];

    if (page.length === 0) {
      lines.push(`offset=${args.offset} aralığın dışında (toplam ${totalCount} oturum var).`);
    } else {
      for (const item of page) {
        const sessionCode = sessionCodeOf(item.source, item.id);
        const subject: SubjectParts = {
          courseHandle: item.courseId ? known.of('D', item.courseId) : null,
          courseLabel: item.courseId ? (courseById.get(item.courseId) ?? '?') : null,
          topicHandle: item.topicId ? known.of('K', item.topicId) : null,
          topicTitle: item.topicId ? (topicById.get(item.topicId)?.title ?? '?') : null,
          taskHandle: item.taskId ? known.of('T', item.taskId) : null,
          taskTitle: item.taskId ? (taskById.get(item.taskId)?.title ?? '?') : null,
        };
        lines.push(
          formatSessionLine({
            sessionCode,
            startedAt: item.startedAt,
            endedAt: item.endedAt,
            minutes: item.minutes,
            source: item.source,
            timeZone,
            subject,
          }),
        );
        structuredSessions.push({
          session: sessionCode,
          id: item.id,
          source: item.source,
          minutes: item.minutes,
          startedAt: item.startedAt,
          endedAt: item.endedAt,
          course: subject.courseHandle,
          topic: subject.topicHandle,
          task: subject.taskHandle,
        });
      }
      const nextOffset = args.offset + page.length;
      if (nextOffset < totalCount) {
        lines.push(`Sonraki sayfa için offset=${nextOffset} kullan (${totalCount - nextOffset} oturum daha var).`);
      }
    }

    return {
      text: lines.join('\n'),
      label: `Çalışma kayıtları listelendi (${totalCount} oturum)`,
      structured: {
        totalCount,
        totalMinutes,
        fromDay,
        toDay: scope.today,
        sessions: structuredSessions,
      },
    };
  },
});

const LogStudyTimeResultSchema = z.object({
  id: z.string(),
  duplicate: z.boolean(),
  course_id: z.string().nullable(),
  topic_id: z.string().nullable(),
  task_id: z.string().nullable(),
  started_at: z.string(),
  minutes: z.number(),
});

const logStudyTime = tool({
  name: 'log_study_time',
  description:
    'Record a finished study stretch that the student says they actually studied (never guess or fabricate one). Give ' +
    'minutes (1–720), daysAhead from get_state\'s CALENDAR (0 = today, -1 = yesterday, down to -400), and optional start ' +
    'time "HH:MM" in the student\'s local clock (required for past days; omitted for today means it just ended now). ' +
    'Optional course (D…), topic (K…) or task (T…) handles; omit all three for "Konu dışı". Nothing deletes study time.',
  input: z.object({
    minutes: z.number().int().min(1).max(720).describe('Minutes actually studied (1–720).'),
    daysAhead: z
      .number()
      .int()
      .min(-400)
      .max(0)
      .default(0)
      .describe('Day offset from get_state CALENDAR: 0 = today, -1 = yesterday, down to -400.'),
    start: z
      .string()
      .regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Saat 24 saatlik "HH:MM" biçiminde olmalı.')
      .optional()
      .describe('Local start time "HH:MM" (24h). Required when daysAhead < 0; omitted for today means the stretch ends now.'),
    course: handle('Course handle (D…). Omit for "Konu dışı".').optional(),
    topic: handle('Topic handle (K…).').optional(),
    task: handle('Task handle (T…). Cannot be a group container; pick one of its steps.').optional(),
  }),
  annotations: { title: 'Çalışma süresi kaydet', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(`⏱️ Çalışma süresi: ${args.minutes} dk`, `Çalışma süresi kaydedildi (${args.minutes} dk)`),
  async run(scope, args) {
    const { user, userId, handles: known } = scope.ctx;
    const courseId = args.course ? known.idOf(args.course, 'D') : null;
    if (args.course && !courseId) {
      return { text: `${args.course} bilinmiyor: get_state ya da search ile dersin tutamacını al.`, isError: true };
    }
    const topicId = args.topic ? known.idOf(args.topic, 'K') : null;
    if (args.topic && !topicId) {
      return { text: `${args.topic} bilinmiyor: get_state ya da search ile konunun tutamacını al.`, isError: true };
    }
    const taskId = args.task ? known.idOf(args.task, 'T') : null;
    if (args.task && !taskId) {
      return { text: `${args.task} bilinmiyor: get_state ya da search ile görevin tutamacını al.`, isError: true };
    }

    const timeZone = await loadTimeZone(scope);
    const resolved = resolveStudyStart({
      today: scope.today,
      daysAhead: args.daysAhead,
      minutes: args.minutes,
      start: args.start,
      timeZone,
    });
    if ('error' in resolved) return { text: resolved.error, isError: true };

    const { data, error } = await user.rpc('log_study_time', {
      p_started_at: resolved.startedAt.toISOString(),
      p_minutes: args.minutes,
      ...(courseId ? { p_course_id: courseId } : {}),
      ...(topicId ? { p_topic_id: topicId } : {}),
      ...(taskId ? { p_task_id: taskId } : {}),
    });
    if (error) {
      const mapped = mapLogStudyTimeError(error);
      if (mapped) return { text: mapped, isError: true };
      throw dbError('log study time', error);
    }

    const parsed = LogStudyTimeResultSchema.safeParse(data);
    if (!parsed.success) throw dbError('parse log_study_time result', parsed.error);
    const row = parsed.data;

    const fetchCourseLabel = async (id: string | null): Promise<string | null> => {
      if (!id) return null;
      const res = await user.from('courses').select('name, code').eq('user_id', userId).eq('id', id).maybeSingle();
      return res.data ? (res.data.code ?? res.data.name) : '?';
    };
    const fetchTopicTitle = async (id: string | null): Promise<string | null> => {
      if (!id) return null;
      const res = await user.from('topics').select('title').eq('user_id', userId).eq('id', id).maybeSingle();
      return res.data?.title ?? '?';
    };
    const fetchTaskTitle = async (id: string | null): Promise<string | null> => {
      if (!id) return null;
      const res = await user.from('tasks').select('title').eq('user_id', userId).eq('id', id).maybeSingle();
      return res.data?.title ?? '?';
    };

    const [courseLabel, topicTitle, taskTitle] = await Promise.all([
      fetchCourseLabel(row.course_id),
      fetchTopicTitle(row.topic_id),
      fetchTaskTitle(row.task_id),
    ]);

    const subject: SubjectParts = {
      courseHandle: row.course_id ? known.of('D', row.course_id) : null,
      courseLabel,
      topicHandle: row.topic_id ? known.of('K', row.topic_id) : null,
      topicTitle,
      taskHandle: row.task_id ? known.of('T', row.task_id) : null,
      taskTitle,
    };

    forgetStudyRecord(scope.ctx);
    scope.ctx.invalidate.add('capacity');
    if (row.task_id) scope.ctx.invalidate.add('tasks');

    const text = formatLogResult({
      duplicate: row.duplicate,
      startedAt: row.started_at,
      minutes: row.minutes,
      timeZone,
      subject,
    });
    const sessionCode = `fs:${row.id.slice(0, 8).toLowerCase()}`;
    return {
      text,
      summary: text,
      structured: {
        session: sessionCode,
        id: row.id,
        duplicate: row.duplicate,
        minutes: row.minutes,
        startedAt: row.started_at,
        course: subject.courseHandle,
        topic: subject.topicHandle,
        task: subject.taskHandle,
      },
    };
  },
});

const EditStudySessionResultSchema = z.object({
  edit_id: z.string(),
  source: z.enum(['focus_sessions', 'task_sessions']),
  id: z.string(),
  course_id: z.string().nullable(),
  topic_id: z.string().nullable(),
  task_id: z.string().nullable(),
  minutes: z.number(),
  started_at: z.string(),
  ended_at: z.string(),
});

const editStudySession = tool({
  name: 'edit_study_session',
  description:
    'Edit an existing finished study stretch (`fs:<8hex>` from focus_sessions or `ts:<8hex>` from task_sessions, listed by ' +
    'list_study_sessions) through an audited SECURITY DEFINER RPC (public.edit_study_session): change minutes (1–720), ' +
    'start time/day, or course/topic/task (pass course:"none" to mark a focus session "Konu dışı"). Every edit is recorded ' +
    'with before/after values in study_session_edits; sessions can never be deleted.',
  input: z.object({
    session: z
      .string()
      .trim()
      .min(10)
      .max(50)
      .describe(`Session code from list_study_sessions: "fs:<8hex>" (Focus Timer / manual) or "ts:<8hex>" (${APP_NAME} stopwatch).`),
    minutes: z.number().int().min(1).max(720).optional().describe('Corrected duration in minutes (1–720).'),
    day: dayField('Corrected local calendar date YYYY-MM-DD or day offset (0 = today, -1 = yesterday, down to -400).').optional(),
    start: z
      .string()
      .regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Saat 24 saatlik "HH:MM" biçiminde olmalı.')
      .optional()
      .describe('Corrected local start time "HH:MM" (24h).'),
    course: z
      .string()
      .trim()
      .min(2)
      .max(20)
      .optional()
      .describe('Course handle (D…), or "none" to clear subject ("Konu dışı", focus sessions only).'),
    topic: handle('Topic handle (K…).').optional(),
    task: handle('Task handle (T…). Cannot be a group container.').optional(),
    note: z.string().trim().max(400).optional().describe('Short reason saved in the edit audit log (study_session_edits).'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Çalışma kaydını düzelt', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(`⏱️ Çalışma kaydı düzeltme: ${args.session}`, `Çalışma kaydı düzeltildi (${args.session})`),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { user, userId, handles: known } = scope.ctx;
    const parsedRef = parseSessionRef(args.session);
    if (!parsedRef) {
      throw new McpToolError(
        'INVALID_PARAMS',
        `"${args.session}" geçerli bir çalışma kaydı kodu değil: list_study_sessions çıktısındaki fs:<8hex> veya ts:<8hex> kodunu kullan.`,
      );
    }

    const hasChange =
      args.minutes !== undefined ||
      args.day !== undefined ||
      args.start !== undefined ||
      args.course !== undefined ||
      args.topic !== undefined ||
      args.task !== undefined;
    if (!hasChange) {
      throw new McpToolError(
        'INVALID_PARAMS',
        'En az bir değiştirilecek alan verilmelidir (minutes, day, start, course, topic veya task).',
      );
    }

    const clearSubject = args.course?.toLowerCase() === 'none';
    if (clearSubject && (args.topic !== undefined || args.task !== undefined)) {
      throw new McpToolError(
        'INVALID_PARAMS',
        'course:"none" ile birlikte topic veya task verilemez.',
      );
    }

    const courseId = !clearSubject && args.course ? known.idOf(args.course, 'D') : null;
    if (!clearSubject && args.course && !courseId) {
      throw new McpToolError('NOT_FOUND', `${args.course} bilinmiyor: get_state ya da search ile dersin tutamacını al.`);
    }
    const topicId = args.topic ? known.idOf(args.topic, 'K') : null;
    if (args.topic && !topicId) {
      throw new McpToolError('NOT_FOUND', `${args.topic} bilinmiyor: get_state ya da search ile konunun tutamacını al.`);
    }
    const taskId = args.task ? known.idOf(args.task, 'T') : null;
    if (args.task && !taskId) {
      throw new McpToolError('NOT_FOUND', `${args.task} bilinmiyor: get_state ya da search ile görevin tutamacını al.`);
    }

    // Read-only lookup (direct UPDATE/DELETE on study session tables is never performed).
    let matched: { id: string; started_at: string; minutes: number | null } | null = null;
    if (parsedRef.isFullUuid) {
      const { data, error } = await user
        .from(parsedRef.source)
        .select('id, started_at, minutes')
        .eq('user_id', userId)
        .eq('id', parsedRef.prefixOrUuid)
        .maybeSingle();
      if (error) throw dbError('lookup study session', error);
      matched = data;
    } else {
      const low = `${parsedRef.prefixOrUuid}-0000-0000-0000-000000000000`;
      const high = `${parsedRef.prefixOrUuid}-ffff-ffff-ffff-ffffffffffff`;
      const { data, error } = await user
        .from(parsedRef.source)
        .select('id, started_at, minutes')
        .eq('user_id', userId)
        .gte('id', low)
        .lte('id', high)
        .limit(2);
      if (error) throw dbError('lookup study session by prefix', error);
      if ((data ?? []).length > 1) {
        throw new McpToolError(
          'AMBIGUOUS_CODE',
          `${args.session} birden fazla kayda uyuyor; list_study_sessions çıktısındaki tam UUID ile çağır.`,
        );
      }
      matched = data?.[0] ?? null;
    }
    if (!matched) {
      throw new McpToolError('NOT_FOUND', `${args.session} çalışma kaydı bulunamadı.`);
    }

    const timeZone = await loadTimeZone(scope);
    let startedAtIso: string | undefined;
    if (args.day !== undefined || args.start !== undefined) {
      const prev = localPartsIn(matched.started_at, timeZone);
      const nextDay =
        args.day !== undefined
          ? resolveDayParam(args.day, scope.today, { minDays: -400, maxDays: 0, field: 'day' })
          : prev.date;
      const nextTime = args.start ?? prev.time;
      const utc = localDateTimeToUtc(nextDay, nextTime, timeZone);
      if (Number.isNaN(utc.getTime())) {
        throw new McpToolError('INVALID_PARAMS', 'Başlangıç tarihi/saati okunamadı.');
      }
      startedAtIso = utc.toISOString();
    }

    const { data, error } = await user.rpc('edit_study_session', {
      p_source: parsedRef.source,
      p_session_id: matched.id,
      ...(courseId ? { p_course_id: courseId } : {}),
      ...(topicId ? { p_topic_id: topicId } : {}),
      ...(taskId ? { p_task_id: taskId } : {}),
      ...(clearSubject ? { p_clear_subject: true } : {}),
      ...(args.minutes !== undefined ? { p_minutes: args.minutes } : {}),
      ...(startedAtIso ? { p_started_at: startedAtIso } : {}),
      p_actor: scope.deps.session.actorKind,
      ...(args.note ? { p_note: args.note } : {}),
    });
    if (error) {
      const mapped = mapEditStudySessionError(error);
      if (mapped) {
        const code = error.code === 'P0002' ? 'NOT_FOUND' : 'INVALID_PARAMS';
        throw new McpToolError(code, mapped);
      }
      throw dbError('edit study session', error);
    }

    const parsed = EditStudySessionResultSchema.safeParse(data);
    if (!parsed.success) throw dbError('parse edit_study_session result', parsed.error);
    const row = parsed.data;

    const [courseRes, topicRes, taskRes] = await Promise.all([
      row.course_id
        ? user.from('courses').select('name, code').eq('user_id', userId).eq('id', row.course_id).maybeSingle()
        : Promise.resolve({ data: null }),
      row.topic_id
        ? user.from('topics').select('title').eq('user_id', userId).eq('id', row.topic_id).maybeSingle()
        : Promise.resolve({ data: null }),
      row.task_id
        ? user.from('tasks').select('title').eq('user_id', userId).eq('id', row.task_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const subject: SubjectParts = {
      courseHandle: row.course_id ? known.of('D', row.course_id) : null,
      courseLabel: courseRes.data ? (courseRes.data.code ?? courseRes.data.name) : null,
      topicHandle: row.topic_id ? known.of('K', row.topic_id) : null,
      topicTitle: topicRes.data?.title ?? null,
      taskHandle: row.task_id ? known.of('T', row.task_id) : null,
      taskTitle: taskRes.data?.title ?? null,
    };

    forgetStudyRecord(scope.ctx);
    scope.ctx.invalidate.add('capacity');
    if (row.task_id) scope.ctx.invalidate.add('tasks');

    const start = localPartsIn(row.started_at, timeZone);
    const end = localPartsIn(row.ended_at, timeZone);
    const sessionCode = `${row.source === 'task_sessions' ? 'ts' : 'fs'}:${row.id.slice(0, 8).toLowerCase()}`;
    const text = `Düzeltildi [${sessionCode}]: ${start.date} ${start.time}–${end.time} · ${row.minutes} dk · ${formatSessionSubject(subject)} (düzeltme kaydı tutuldu).`;
    return {
      text,
      summary: text,
      structured: {
        editId: row.edit_id,
        session: sessionCode,
        source: row.source,
        id: row.id,
        minutes: row.minutes,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        course: subject.courseHandle,
        topic: subject.topicHandle,
        task: subject.taskHandle,
      },
    };
  },
});

export const STUDY_TIME_TOOLS: readonly ToolDef[] = [listStudySessions, logStudyTime, editStudySession] as ToolDef[];
