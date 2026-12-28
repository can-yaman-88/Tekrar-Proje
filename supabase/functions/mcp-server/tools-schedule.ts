// Faz 4 study tools:
//   - 5.1 manage_schedule   — create/update/delete fixed weekly blocks (B<8hex>),
//                             per-date exceptions, attend flag, validFrom/validUntil,
//                             course-less blocks (training/work/other), and day window (08:00–22:00 or overnight 02:30)
//   - 5.2 calendar_sync     — check Google Calendar sync status or run an immediate sync
//   - 7.4 set_quiz_settings — store default quiz/material preferences on profiles.quiz_settings
import { z } from 'zod';
import {
  type QuizSettings,
  QuizSettingsSchema,
  SCHEDULE_BLOCK_KINDS,
  ScheduleBlockKindSchema,
} from '../_shared/contracts/assistant.contract.ts';
import type { Json, TablesUpdate } from '../_shared/database.types.ts';
import {
  DEFAULT_DAY_WINDOW_END,
  DEFAULT_DAY_WINDOW_START,
  normaliseDayWindow,
  parseScheduleKind,
  SCHEDULE_KIND_LABELS,
  shortTime,
} from '../_shared/domain/schedule.ts';
import { HttpError } from '../_shared/errors.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { getCalendarStatus, runCalendarSync, triggerCalendarSyncInBackground } from '../google-calendar-sync/sync.ts';
import { isValidIsoDate } from './dates.ts';
import { formatItemResults, type ItemResult, McpToolError } from './errors.ts';
import { codeOf, resolvePermanentId } from './permanent-handles.ts';
import { basePlan, handle, requestIdField, tool, type ToolDef } from './tool-def.ts';

const dbError = (operation: string, cause: unknown) =>
  new HttpError('internal', `Database error during ${operation}.`, { cause });

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_TR = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] as const;

const timeField = z.string().regex(HHMM_RE, 'Saat 24 saatlik "HH:MM" biçiminde olmalı.');
const optDateField = z.string().regex(ISO_DATE_RE, 'Tarih YYYY-MM-DD biçiminde olmalı.');

const CreateScheduleBlockSchema = z
  .object({
    course: handle('Course handle (D…). Omit for course-less blocks (training, work, other).').optional(),
    title: z.string().trim().min(1).max(120).optional().describe('Block title; required when `course` is omitted.'),
    kind: ScheduleBlockKindSchema.default('lecture').describe('lecture | recitation | lab | training | work | other.'),
    weekday: z.number().int().min(1).max(7).describe('ISO weekday: 1 Monday … 7 Sunday.'),
    startTime: timeField.describe('Start time HH:MM (24h).'),
    endTime: timeField.describe('End time HH:MM (24h, must be after startTime).'),
    location: z.string().trim().max(80).optional(),
    attend: z.boolean().default(true).describe('false: student skips this block; does not consume daily capacity or mas_get_day free windows.'),
    validFrom: optDateField.optional().describe('Optional first active date YYYY-MM-DD (inclusive).'),
    validUntil: optDateField.optional().describe('Optional last active date YYYY-MM-DD (inclusive).'),
  })
  .refine((v) => Boolean(v.course || v.title), { message: 'course veya title alanlarından en az biri zorunludur.' })
  .refine((v) => v.endTime > v.startTime, { message: 'Bitiş saati başlangıç saatinden sonra olmalı.' })
  .refine((v) => !v.validFrom || !v.validUntil || v.validUntil >= v.validFrom, {
    message: 'validUntil, validFrom tarihinden önce olamaz.',
  });

const UpdateScheduleBlockSchema = z.object({
  block: handle('Schedule block handle (B<8hex>).'),
  course: z.string().trim().min(2).max(16).optional().describe('New course handle (D…), or "none" to detach.'),
  title: z.string().trim().max(120).nullable().optional().describe('New title, or null to clear.'),
  kind: ScheduleBlockKindSchema.optional(),
  weekday: z.number().int().min(1).max(7).optional(),
  startTime: timeField.optional(),
  endTime: timeField.optional(),
  location: z.string().trim().max(80).nullable().optional(),
  attend: z.boolean().optional(),
  validFrom: optDateField.nullable().optional(),
  validUntil: optDateField.nullable().optional(),
});

const ScheduleExceptionInputSchema = z.object({
  block: handle('Schedule block handle (B<8hex>).'),
  date: optDateField.describe('Calendar date YYYY-MM-DD for this single-day exception.'),
  cancelled: z.boolean().default(true).describe('true: cancel this block on `date` so it frees capacity and free windows.'),
  note: z.string().trim().max(200).nullable().optional(),
  remove: z.boolean().optional().describe('true: delete the exception row for `(block, date)` instead of upserting.'),
});

const DayWindowInputSchema = z.object({
  start: timeField.describe('Active day start HH:MM (default 08:00).'),
  end: timeField.describe('Active day end HH:MM (default 22:00; values <= start wrap past midnight, e.g. 02:30).'),
});

// ---------------------------------------------------------------------------
// 5.1 manage_schedule
// ---------------------------------------------------------------------------
const manageSchedule = tool({
  name: 'manage_schedule',
  description:
    'Manage the student\'s fixed weekly schedule (permanent block codes B<8hex>: lectures, recitations, labs, and ' +
    'course-less blocks such as training, work, other), single-date exceptions (cancelled holiday/week), and the active ' +
    'day window (default 08:00–22:00; overnight end like 02:30 supported). Blocks with `attend: false` stay listed but ' +
    'never consume daily capacity or mas_get_day free windows. Pass `list: true` alone to read the current schedule ' +
    'without writing. Changes trigger Google Calendar sync when schedule sync is enabled.',
  input: z.object({
    list: z.boolean().optional().describe('true: include the current schedule blocks, exceptions and day window in the response (read-only when given alone).'),
    create: z.array(CreateScheduleBlockSchema).max(30).optional(),
    update: z.array(UpdateScheduleBlockSchema).max(30).optional(),
    delete: z.array(handle('Schedule block handle (B<8hex>) to delete.')).max(30).optional(),
    exceptions: z.array(ScheduleExceptionInputSchema).max(40).optional(),
    dayWindow: DayWindowInputSchema.optional().describe('Update profiles.day_window_start / day_window_end for mas_get_day free windows.'),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Ders programı ve gün penceresi', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  writes: true,
  readOnlyArgs: (args) =>
    Boolean(
      args.list &&
        !args.create?.length &&
        !args.update?.length &&
        !args.delete?.length &&
        !args.exceptions?.length &&
        !args.dayWindow,
    ),
  plan: (args) => {
    const readOnly =
      Boolean(args.list) &&
      !args.create?.length &&
      !args.update?.length &&
      !args.delete?.length &&
      !args.exceptions?.length &&
      !args.dayWindow;
    return {
      ...basePlan(readOnly ? null : '📅 Sabit program güncellendi', readOnly ? 'Sabit program okundu' : 'Sabit program güncellendi'),
      requestId: args.requestId,
    };
  },
  async run(scope, args) {
    const { ctx, deps, today } = scope;
    const { user, service, userId, handles } = ctx;

    const hasMutation = Boolean(
      args.create?.length ||
        args.update?.length ||
        args.delete?.length ||
        args.exceptions?.length ||
        args.dayWindow,
    );
    if (!hasMutation && !args.list) {
      throw new McpToolError(
        'INVALID_PARAMS',
        'En az bir işlem ver: list, create, update, delete, exceptions veya dayWindow.',
      );
    }

    const results: ItemResult[] = [];
    let mutatedSchedule = false;
    let mutatedWindow = false;

    // 1. Create blocks
    for (let i = 0; i < (args.create?.length ?? 0); i++) {
      const item = args.create![i]!;
      const courseId = item.course ? handles.idOf(item.course, 'D') : null;
      if (item.course && !courseId) {
        results.push({ index: i, input: `create[${i}] ${item.course}`, status: 'rejected', reason: `${item.course} dersi bulunamadı.` });
        continue;
      }
      if (item.validFrom && !isValidIsoDate(item.validFrom)) {
        results.push({ index: i, input: `create[${i}]`, status: 'rejected', reason: `Geçersiz validFrom: ${item.validFrom}` });
        continue;
      }
      if (item.validUntil && !isValidIsoDate(item.validUntil)) {
        results.push({ index: i, input: `create[${i}]`, status: 'rejected', reason: `Geçersiz validUntil: ${item.validUntil}` });
        continue;
      }
      const id = crypto.randomUUID();
      const { error } = await user.from('class_sessions').insert({
        id,
        user_id: userId,
        course_id: courseId,
        title: item.title?.trim() || null,
        kind: item.kind,
        is_lab: item.kind === 'lab',
        weekday: item.weekday,
        start_time: item.startTime,
        end_time: item.endTime,
        location: item.location?.trim() || null,
        attend: item.attend,
        valid_from: item.validFrom ?? null,
        valid_until: item.validUntil ?? null,
      });
      if (error) {
        results.push({ index: i, input: `create[${i}]`, status: 'rejected', reason: error.message });
        continue;
      }
      mutatedSchedule = true;
      const blockCode = codeOf('B', id);
      results.push({
        index: i,
        input: `create[${i}] ${WEEKDAY_TR[item.weekday]} ${item.startTime}–${item.endTime}`,
        status: 'applied',
        handle: blockCode,
        reason: item.attend ? 'eklendi' : 'eklendi (attend:false)',
      });
    }

    // 2. Update blocks
    for (let i = 0; i < (args.update?.length ?? 0); i++) {
      const item = args.update![i]!;
      const id = resolvePermanentId(handles, item.block, 'B');
      if (!id) {
        results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'rejected', reason: `${item.block} bloğu bulunamadı.` });
        continue;
      }
      const { data: current, error: readErr } = await user
        .from('class_sessions')
        .select('id, course_id, title, kind, weekday, start_time, end_time, valid_from, valid_until')
        .eq('id', id)
        .maybeSingle();
      if (readErr) throw dbError('load class session', readErr);
      if (!current) {
        results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'rejected', reason: `${item.block} bloğu bulunamadı.` });
        continue;
      }

      const patch: TablesUpdate<'class_sessions'> = {};
      if (item.course !== undefined) {
        if (item.course.toLowerCase() === 'none') {
          patch.course_id = null;
        } else {
          const courseId = handles.idOf(item.course, 'D');
          if (!courseId) {
            results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'rejected', reason: `${item.course} dersi bulunamadı.` });
            continue;
          }
          patch.course_id = courseId;
        }
      }
      if (item.title !== undefined) patch.title = item.title ? item.title.trim() || null : null;
      if (item.kind !== undefined) {
        patch.kind = item.kind;
        patch.is_lab = item.kind === 'lab';
      }
      if (item.weekday !== undefined) patch.weekday = item.weekday;
      if (item.startTime !== undefined) patch.start_time = item.startTime;
      if (item.endTime !== undefined) patch.end_time = item.endTime;
      if (item.location !== undefined) patch.location = item.location ? item.location.trim() || null : null;
      if (item.attend !== undefined) patch.attend = item.attend;
      if (item.validFrom !== undefined) {
        if (item.validFrom !== null && !isValidIsoDate(item.validFrom)) {
          results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'rejected', reason: `Geçersiz validFrom: ${item.validFrom}` });
          continue;
        }
        patch.valid_from = item.validFrom;
      }
      if (item.validUntil !== undefined) {
        if (item.validUntil !== null && !isValidIsoDate(item.validUntil)) {
          results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'rejected', reason: `Geçersiz validUntil: ${item.validUntil}` });
          continue;
        }
        patch.valid_until = item.validUntil;
      }

      const nextStart = shortTime(patch.start_time ?? current.start_time);
      const nextEnd = shortTime(patch.end_time ?? current.end_time);
      if (nextEnd <= nextStart) {
        results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'rejected', reason: 'Bitiş saati başlangıçtan sonra olmalı.' });
        continue;
      }
      const nextCourse = 'course_id' in patch ? patch.course_id : current.course_id;
      const nextTitle = 'title' in patch ? patch.title : current.title;
      if (!nextCourse && (!nextTitle || !nextTitle.trim())) {
        results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'rejected', reason: 'Derssiz blokta başlık (title) zorunludur.' });
        continue;
      }
      const nextFrom = 'valid_from' in patch ? patch.valid_from : current.valid_from;
      const nextUntil = 'valid_until' in patch ? patch.valid_until : current.valid_until;
      if (nextFrom && nextUntil && nextUntil < nextFrom) {
        results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'rejected', reason: 'validUntil, validFrom tarihinden önce olamaz.' });
        continue;
      }
      if (Object.keys(patch).length === 0) {
        results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'skipped', handle: codeOf('B', id), reason: 'Değişiklik verilmedi.' });
        continue;
      }

      const { error } = await user.from('class_sessions').update(patch).eq('id', id);
      if (error) {
        results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'rejected', reason: error.message });
        continue;
      }
      mutatedSchedule = true;
      results.push({ index: i, input: `update[${i}] ${item.block}`, status: 'applied', handle: codeOf('B', id), reason: 'güncellendi' });
    }

    // 3. Delete blocks
    for (let i = 0; i < (args.delete?.length ?? 0); i++) {
      const raw = args.delete![i]!;
      const id = resolvePermanentId(handles, raw, 'B');
      if (!id) {
        results.push({ index: i, input: `delete[${i}] ${raw}`, status: 'rejected', reason: `${raw} bloğu bulunamadı.` });
        continue;
      }
      const { data: gone, error } = await user.from('class_sessions').delete().eq('id', id).select('id');
      if (error) {
        results.push({ index: i, input: `delete[${i}] ${raw}`, status: 'rejected', reason: error.message });
        continue;
      }
      if (!gone || gone.length === 0) {
        results.push({ index: i, input: `delete[${i}] ${raw}`, status: 'skipped', handle: codeOf('B', id), reason: 'Zaten silinmiş.' });
        continue;
      }
      mutatedSchedule = true;
      results.push({ index: i, input: `delete[${i}] ${raw}`, status: 'applied', handle: codeOf('B', id), reason: 'silindi' });
    }

    // 4. Single-date exceptions
    for (let i = 0; i < (args.exceptions?.length ?? 0); i++) {
      const ex = args.exceptions![i]!;
      const sessionId = resolvePermanentId(handles, ex.block, 'B');
      if (!sessionId) {
        results.push({ index: i, input: `exceptions[${i}] ${ex.block}`, status: 'rejected', reason: `${ex.block} bloğu bulunamadı.` });
        continue;
      }
      if (!isValidIsoDate(ex.date)) {
        results.push({ index: i, input: `exceptions[${i}] ${ex.date}`, status: 'rejected', reason: `Geçersiz tarih: ${ex.date}` });
        continue;
      }
      if (ex.remove) {
        const { error } = await user
          .from('class_session_exceptions')
          .delete()
          .eq('session_id', sessionId)
          .eq('exception_date', ex.date);
        if (error) {
          results.push({ index: i, input: `exceptions[${i}] ${ex.block}@${ex.date}`, status: 'rejected', reason: error.message });
          continue;
        }
        mutatedSchedule = true;
        results.push({ index: i, input: `exceptions[${i}] ${ex.block}@${ex.date}`, status: 'applied', handle: codeOf('B', sessionId), reason: 'istisna kaldırıldı' });
      } else {
        const { error } = await user.from('class_session_exceptions').upsert(
          {
            user_id: userId,
            session_id: sessionId,
            exception_date: ex.date,
            cancelled: ex.cancelled,
            note: ex.note ? ex.note.trim() || null : null,
          },
          { onConflict: 'session_id,exception_date' },
        );
        if (error) {
          results.push({ index: i, input: `exceptions[${i}] ${ex.block}@${ex.date}`, status: 'rejected', reason: error.message });
          continue;
        }
        mutatedSchedule = true;
        results.push({
          index: i,
          input: `exceptions[${i}] ${ex.block}@${ex.date}`,
          status: 'applied',
          handle: codeOf('B', sessionId),
          reason: ex.cancelled ? 'bu gün iptal edildi' : 'istisna güncellendi',
        });
      }
    }

    // 5. Day window setting
    let savedWindow = normaliseDayWindow();
    if (args.dayWindow) {
      const { error } = await user
        .from('profiles')
        .update({
          day_window_start: args.dayWindow.start,
          day_window_end: args.dayWindow.end,
        })
        .eq('id', userId);
      if (error) throw dbError('update day window', error);
      mutatedWindow = true;
      savedWindow = normaliseDayWindow(args.dayWindow.start, args.dayWindow.end);
    }

    if (mutatedSchedule || mutatedWindow) {
      ctx.invalidate.add('capacity');
      ctx.invalidate.add('weekly-plan');
    }
    if (mutatedSchedule) {
      triggerCalendarSyncInBackground({ service, env: deps.env, userId, log: deps.log });
    }

    // Always read back current blocks + window so the caller has exact B… codes and state.
    const [blocksRes, excRes, profileRes] = await Promise.all([
      user
        .from('class_sessions')
        .select('id, course_id, title, kind, weekday, start_time, end_time, location, is_lab, attend, valid_from, valid_until, course:courses!class_sessions_course_fk(name, code)')
        .order('weekday', { ascending: true })
        .order('start_time', { ascending: true }),
      user
        .from('class_session_exceptions')
        .select('session_id, exception_date, cancelled, note')
        .gte('exception_date', today)
        .order('exception_date', { ascending: true })
        .limit(100),
      user.from('profiles').select('day_window_start, day_window_end').eq('id', userId).maybeSingle(),
    ]);
    if (blocksRes.error) throw dbError('list class sessions', blocksRes.error);
    if (excRes.error) throw dbError('list class session exceptions', excRes.error);

    const windowNow = normaliseDayWindow(
      profileRes.data?.day_window_start ?? (mutatedWindow ? savedWindow.start : DEFAULT_DAY_WINDOW_START),
      profileRes.data?.day_window_end ?? (mutatedWindow ? savedWindow.end : DEFAULT_DAY_WINDOW_END),
    );

    const blocks = (blocksRes.data ?? []).map((row) => {
      const course = row.course as { name: string; code: string | null } | null;
      const kind = parseScheduleKind(row.kind, row.is_lab);
      return {
        handle: codeOf('B', row.id),
        course: row.course_id ? handles.of('D', row.course_id) : null,
        courseLabel: course ? (course.code ?? course.name) : null,
        title: row.title,
        kind,
        weekday: row.weekday,
        startTime: shortTime(row.start_time),
        endTime: shortTime(row.end_time),
        location: row.location,
        attend: row.attend,
        validFrom: row.valid_from,
        validUntil: row.valid_until,
      };
    });

    const exceptions = (excRes.data ?? []).map((row) => ({
      block: codeOf('B', row.session_id),
      date: row.exception_date,
      cancelled: row.cancelled,
      note: row.note,
    }));

    const outLines: string[] = [];
    if (results.length > 0) outLines.push(formatItemResults(results));
    if (mutatedWindow) {
      outLines.push(`Gün penceresi güncellendi: ${windowNow.start}–${windowNow.end}`);
    } else {
      outLines.push(`Gün penceresi: ${windowNow.start}–${windowNow.end}`);
    }

    if (blocks.length === 0) {
      outLines.push('Sabit program boş.');
    } else {
      outLines.push(`Sabit program (${blocks.length} blok):`);
      for (const b of blocks) {
        const label = [b.courseLabel, b.title].filter(Boolean).join(' · ') || SCHEDULE_KIND_LABELS[b.kind];
        const meta = [
          SCHEDULE_KIND_LABELS[b.kind],
          b.location ?? null,
          !b.attend ? 'attend:false' : null,
          b.validFrom || b.validUntil ? `${b.validFrom ?? '…'}..${b.validUntil ?? '…'}` : null,
        ].filter(Boolean);
        outLines.push(`- [${b.handle}] ${WEEKDAY_TR[b.weekday]} ${b.startTime}–${b.endTime} · ${label} (${meta.join(' · ')})`);
      }
    }
    if (exceptions.length > 0) {
      outLines.push('Yaklaşan istisnalar:');
      for (const ex of exceptions) {
        outLines.push(`- [${ex.block}] ${ex.date}: ${ex.cancelled ? 'iptal' : 'etkin'}${ex.note ? ` (${ex.note})` : ''}`);
      }
    }

    const rejectedOnly = hasMutation && !mutatedSchedule && !mutatedWindow && results.some((r) => r.status === 'rejected');
    return {
      text: outLines.join('\n'),
      isError: rejectedOnly,
      ...(hasMutation ? { summary: `Sabit program güncellendi (${blocks.length} blok, pencere ${windowNow.start}–${windowNow.end}).` } : {}),
      structured: {
        dayWindow: windowNow,
        blocks,
        exceptions,
        ...(results.length > 0 ? { results } : {}),
        kinds: [...SCHEDULE_BLOCK_KINDS],
      },
    };
  },
});

// ---------------------------------------------------------------------------
// 5.2 calendar_sync
// ---------------------------------------------------------------------------
const calendarSync = tool({
  name: 'calendar_sync',
  description:
    'Check Google Calendar sync status (`action: "status"`) or trigger an immediate sync (`action: "run"`) to the ' +
    'student\'s own separate Google Calendar (status names it; exams with 90/30 min reminders, homework deadlines, and optional ' +
    'attending schedule blocks). Connecting or disconnecting happens in web Settings.',
  input: z.object({
    action: z.enum(['status', 'run']).describe('status: read link state and last sync/error; run: sync now.'),
  }),
  annotations: { title: 'Google Takvim eşitlemesi', readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  writes: true,
  readOnlyArgs: (args) => args.action === 'status',
  plan: (args) =>
    basePlan(
      args.action === 'run' ? '📆 Google Takvim eşitlemesi' : null,
      args.action === 'run' ? 'Google Takvim eşitlendi' : 'Google Takvim durumu okundu',
    ),
  async run(scope, args) {
    const { service, userId } = scope.ctx;
    const { env, log } = scope.deps;

    if (args.action === 'status') {
      const status = await getCalendarStatus({ service, env, userId });
      const lines = [
        status.connected
          ? `Google Takvim bağlı · takvim: "${status.calendarName}"${status.calendarId ? ` (${status.calendarId})` : ''}`
          : 'Google Takvim bağlı değil (Ayarlar → Google Takvim kartından bağlanır).',
        `Ders programı eşitlemesi: ${status.syncSchedule ? 'açık' : 'kapalı'}`,
        `Eşitlenen etkinlik: ${status.syncedCount}`,
        `Son eşitleme: ${status.lastSyncAt ?? 'henüz yok'}`,
        ...(status.dirtyAt ? [`Bekleyen değişiklik işareti: ${status.dirtyAt}`] : []),
        ...(status.lastError ? [`Son hata: ${status.lastError}`] : []),
      ];
      return {
        text: lines.join('\n'),
        structured: { status },
      };
    }

    await enforceRateLimit(service, userId, 'gcal');
    const result = await runCalendarSync({ service, env, userId, log });
    if (!result.synced) {
      return {
        text: `Google Takvim eşitlenemedi: ${result.error ?? 'bilinmeyen hata'}`,
        isError: true,
        structured: { result },
      };
    }
    const text =
      `Google Takvim eşitlendi: +${result.created} yeni · ~${result.updated} güncellendi · ` +
      `−${result.deleted} silindi · ${result.unchanged} değişmedi.`;
    return {
      text,
      summary: text,
      structured: { result },
    };
  },
});

// ---------------------------------------------------------------------------
// 7.4 set_quiz_settings
// ---------------------------------------------------------------------------
const setQuizSettings = tool({
  name: 'set_quiz_settings',
  description:
    'Save default preferences for quiz and study material generation (`profiles.quiz_settings`): `noSubParts` (forbid ' +
    'a/b/c sub-parts), `defaultQuestionCount` (3–24), `maxMinutes` (5–300), and `language` ("tr" or "en"). These ' +
    'defaults are injected automatically into create_quiz and create_study_material briefs. Omit all fields to read ' +
    'current settings.',
  input: z.object({
    noSubParts: z.boolean().optional().describe('true: instruct quiz/material writers not to split questions into a/b/c sub-parts.'),
    defaultQuestionCount: z.number().int().min(3).max(24).optional().describe('Default number of questions (3–24).'),
    maxMinutes: z.number().int().min(5).max(300).optional().describe('Target max duration in minutes (5–300).'),
    language: z.enum(['tr', 'en']).optional().describe('Preferred document/quiz language ("tr" or "en").'),
  }),
  annotations: { title: 'Sınav ve materyal tercihleri', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  writes: true,
  readOnlyArgs: (args) =>
    args.noSubParts === undefined &&
    args.defaultQuestionCount === undefined &&
    args.maxMinutes === undefined &&
    args.language === undefined,
  plan: (args) => {
    const readOnly =
      args.noSubParts === undefined &&
      args.defaultQuestionCount === undefined &&
      args.maxMinutes === undefined &&
      args.language === undefined;
    return basePlan(readOnly ? null : '⚙️ Sınav tercihleri', readOnly ? 'Sınav tercihleri okundu' : 'Sınav tercihleri kaydedildi');
  },
  async run(scope, args) {
    const { user, userId } = scope.ctx;
    const { data: currentRow, error: readErr } = await user
      .from('profiles')
      .select('quiz_settings')
      .eq('id', userId)
      .maybeSingle();
    if (readErr) throw dbError('read quiz_settings', readErr);
    const current: QuizSettings = QuizSettingsSchema.safeParse(currentRow?.quiz_settings ?? {}).data ?? {};

    const hasPatch =
      args.noSubParts !== undefined ||
      args.defaultQuestionCount !== undefined ||
      args.maxMinutes !== undefined ||
      args.language !== undefined;

    const merged: QuizSettings = {
      ...current,
      ...(args.noSubParts !== undefined ? { noSubParts: args.noSubParts } : {}),
      ...(args.defaultQuestionCount !== undefined ? { defaultQuestionCount: args.defaultQuestionCount } : {}),
      ...(args.maxMinutes !== undefined ? { maxMinutes: args.maxMinutes } : {}),
      ...(args.language !== undefined ? { language: args.language } : {}),
    };

    if (hasPatch) {
      const { error: writeErr } = await user
        .from('profiles')
        .update({ quiz_settings: merged as unknown as Json })
        .eq('id', userId);
      if (writeErr) throw dbError('update quiz_settings', writeErr);
    }

    const parts = [
      merged.noSubParts !== undefined ? `alt şık yok: ${merged.noSubParts ? 'evet' : 'hayır'}` : null,
      merged.defaultQuestionCount !== undefined ? `varsayılan soru sayısı: ${merged.defaultQuestionCount}` : null,
      merged.maxMinutes !== undefined ? `azami süre: ${merged.maxMinutes} dk` : null,
      merged.language !== undefined ? `dil: ${merged.language === 'tr' ? 'Türkçe' : 'İngilizce'}` : null,
    ].filter(Boolean);

    const summaryText = parts.length > 0 ? parts.join(' · ') : 'Henüz özel sınav tercihi kayıtlı değil.';
    const text = hasPatch ? `Sınav tercihleri kaydedildi: ${summaryText}` : `Sınav tercihleri: ${summaryText}`;
    return {
      text,
      ...(hasPatch ? { summary: text } : {}),
      structured: { quizSettings: merged, updated: hasPatch },
    };
  },
});

export const SCHEDULE_CALENDAR_TOOLS: readonly ToolDef[] = [
  manageSchedule,
  calendarSync,
  setQuizSettings,
] as ToolDef[];
