// Okul radarı's two jobs that change something — reading what is new at the
// school and applying what the student chose — apart from the HTTP handler, so
// that the web app (lms-sync) and an outside AI (mcp-server) run the same code.
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import {
  LMS_HORIZON_DAYS,
  LMS_MAX_FILES,
  LMS_MAX_READ,
  type LmsApplyResponse,
  type LmsFile,
  type LmsReading,
  LmsReadingSchema,
  type LmsSyncResponse,
} from '../_shared/contracts/lms.contract.ts';
import { addDays } from '../_shared/domain/dates.ts';
import { browserFileUrl, isAttendance } from '../_shared/domain/lms.ts';
import { effortRank, type ReasoningEffort } from '../_shared/domain/reasoning-effort.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError, LlmError } from '../_shared/errors.ts';
import { FileTextStore, readStoredFile, sha256Hex } from '../_shared/files/file-text.ts';
import type { Logger } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { salvageWith } from '../daily-checkin/salvage.ts';
import { type ApplyOutcome, applyEvents } from './apply.ts';
import {
  type CalendarEvent,
  calendarCourses,
  collectCalendarItems,
  mergeCourses,
  readCalendar,
  unmatchedCalendarCourses,
  unmatchedNote,
} from './calendar.ts';
import { collectItems, diffItems, type IncomingItem, keepable, type KnownEvent, readingOrder } from './collect.ts';
import { describeMoodleError, type Fetch, makeSafeFetch, MoodleClient, MoodleError } from './moodle.ts';
import { buildReadingPrompt, proposalsFrom, type ReaderContext, type ReaderFile, type ReaderItem, READING_SYSTEM } from './reader.ts';
import { type Credentials, LmsStore, storedCourses } from './store.ts';

const READING_TIMEOUT_MS = 75_000;
/** Teacher's files downloaded in one sync, all updates together. */
const MAX_DOWNLOADS = 10;

const quickEffort = (effort: ReasoningEffort | null): ReasoningEffort | null =>
  effort !== null && effortRank(effort) > effortRank('low') ? 'low' : effort;

/** Local development only: a Moodle stand-in on a private address, over http. */
export const DEV_HOSTS = Deno.env.get('LMS_ALLOW_PRIVATE_HOSTS') === 'true';

/** Every request to a school goes through this: https only, no private hosts, checked redirects. */
export const schoolFetch = (): Fetch => makeSafeFetch(fetch as Fetch, { allowPrivate: DEV_HOSTS });

export const moodleRefusal = (error: unknown): unknown =>
  error instanceof MoodleError ? new HttpError('bad_request', describeMoodleError(error), { cause: error }) : error;

/** A calendar link Moodle no longer takes marks the connection broken, like a key that stopped working. */
export async function refuseCalendar(store: LmsStore, error: unknown): Promise<never> {
  if (error instanceof MoodleError && error.code === 'calendar_auth') {
    await store.markSync({ found: null, error: describeMoodleError(error), disconnect: true });
  }
  throw moodleRefusal(error);
}

/** The calendar's courses joined to the ones it named before. */
export async function keepCalendarCourses(store: LmsStore, events: readonly CalendarEvent[]): Promise<void> {
  await store.saveCourses(mergeCourses(storedCourses((await store.link())?.courses ?? []), calendarCourses(events)));
}

// ---------------------------------------------------------------------------
// The two jobs, with their checks
// ---------------------------------------------------------------------------
export interface RadarDeps {
  store: LmsStore;
  service: TypedClient;
  user: TypedClient;
  userId: string;
  log: Logger;
}

/** "Tara": what is new or changed at the school, read and kept with a suggestion. */
export async function runSync(deps: RadarDeps, today: IsoDate, timeZone: string, fetcher: Fetch = schoolFetch()): Promise<LmsSyncResponse> {
  const credentials = await deps.store.credentials();
  if (!credentials) throw new HttpError('conflict', 'Moodle bağlı değil. Önce okul hesabını bağla.');
  await enforceRateLimit(deps.service, deps.userId, 'lms_sync');
  const started = Date.now();
  const result = await syncUpdates({ ...deps, credentials, today, timeZone, fetch: fetcher });
  deps.log.info('lms_synced', { ...result, notes: result.notes.length, ms: Date.now() - started });
  return result;
}

/** Same as runApply, keeping the planner output + snapshot tasks for structured MCP diffs (2.1). */
export async function runApplyWithPlan(
  deps: RadarDeps,
  today: IsoDate,
  eventIds: readonly string[],
  model: string,
): Promise<{ response: LmsApplyResponse; outcome: ApplyOutcome }> {
  const { store, service, user, userId, log } = deps;
  const events = await store.forApply(eventIds);
  if (events.length === 0) throw new HttpError('conflict', 'Seçilen güncellemeler zaten uygulanmış ya da yoksayılmış.');
  await enforceRateLimit(service, userId, 'checkin');
  const files = await store.fileNames(events.flatMap((event) => event.attachmentIds));
  const outcome = await applyEvents({ service, user, userId, model }, today, events, files);
  // Homework the planner could not place stays in the inbox, said so in the result.
  const unplaced = new Set(outcome.unplaced);
  for (const event of events) {
    if (unplaced.has(event.id)) continue;
    await store.markApplied(event.id, outcome.dailyLogId!, outcome.tasksByEvent.get(event.id) ?? []);
  }
  log.info('lms_applied', { events: events.length, unplaced: unplaced.size, created: outcome.createdTaskIds.length, filed: outcome.filed });
  const { tasksByEvent: _, unplaced: __, plan: ___, tasks: ____, ...response } = outcome;
  return { response, outcome };
}

/** "Seçilenleri uygula": the chosen updates as one "/okul" check-in, undone like any other. */
export async function runApply(deps: RadarDeps, today: IsoDate, eventIds: readonly string[], model: string): Promise<LmsApplyResponse> {
  const { response } = await runApplyWithPlan(deps, today, eventIds, model);
  return response;
}

// ---------------------------------------------------------------------------
// The sync
// ---------------------------------------------------------------------------

export interface SyncDeps {
  store: LmsStore;
  user: TypedClient;
  service: TypedClient;
  userId: string;
  credentials: Credentials;
  today: IsoDate;
  timeZone: string;
  fetch: Fetch;
  log: Logger;
}

async function loadReaderContext(user: TypedClient, today: IsoDate, courses: ReaderContext['courses']): Promise<ReaderContext> {
  const courseIds = courses.map((course) => course.id);
  const [topics, exams, homework] = await Promise.all([
    user
      .from('topics')
      .select('id, course_id, title, week_number, position')
      .in('course_id', courseIds)
      .eq('is_general', false)
      .order('week_number', { ascending: true, nullsFirst: false })
      .order('position', { ascending: true })
      .limit(600),
    user
      .from('exams')
      .select('id, course_id, title, kind, exam_date')
      .in('course_id', courseIds)
      .gte('exam_date', addDays(today, -7))
      .order('exam_date', { ascending: true })
      .limit(60),
    user
      .from('tasks')
      .select('title, due_date, topic:topics!tasks_topic_fk!inner(course_id)')
      .in('topic.course_id', courseIds)
      .or('source.in.(homework,ai_attachment),and(source.eq.manual,is_extra.eq.true)')
      .in('status', ['pending', 'in_progress'])
      .is('parent_task_id', null)
      .gte('due_date', addDays(today, -7))
      .order('due_date', { ascending: true })
      .limit(80),
  ]);
  if (topics.error) throw new HttpError('internal', 'Database error during load topics.', { cause: topics.error });
  if (exams.error) throw new HttpError('internal', 'Database error during load exams.', { cause: exams.error });
  if (homework.error) throw new HttpError('internal', 'Database error during load homework.', { cause: homework.error });
  return {
    today,
    courses,
    topics: topics.data.map((row) => ({ id: row.id, courseId: row.course_id, title: row.title, weekNumber: row.week_number, position: row.position })),
    exams: exams.data.map((row) => ({ id: row.id, courseId: row.course_id, title: row.title, kind: row.kind, date: row.exam_date })),
    homework: homework.data.map((row) => ({
      courseId: (row.topic as unknown as { course_id: string }).course_id,
      title: row.title,
      dueDate: row.due_date,
    })),
  };
}

/** Through the app's key: the matched courses' assignments, announcements and course events, as items. */
async function readThroughKey(
  deps: SyncDeps,
  credentials: { siteUrl: string; token: string },
  courseByLms: ReadonlyMap<number, string>,
  now: number,
  notes: Set<string>,
): Promise<{ items: IncomingItem[]; client: MoodleClient }> {
  const { store, today, timeZone, log } = deps;
  const client = new MoodleClient(deps.fetch, credentials.siteUrl, credentials.token);
  const info = await client.siteInfo().catch(async (error) => {
    if (error instanceof MoodleError && ['invalidtoken', 'accessexception'].includes(error.code)) {
      await store.markSync({ found: null, error: describeMoodleError(error), disconnect: true });
      throw new HttpError('conflict', 'Moodle anahtarı artık geçmiyor (süresi dolmuş ya da şifre değişmiş). Okul hesabını yeniden bağla.');
    }
    throw moodleRefusal(error);
  });

  const safely = async <T>(what: string, work: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      notes.add(error instanceof MoodleError ? `${what} okunamadı: ${describeMoodleError(error)}` : `${what} okunamadı.`);
      log.info('lms_read_failed', { what, message: error instanceof Error ? error.message : String(error) });
      return fallback;
    }
  };

  const lmsIds = [...courseByLms.keys()];
  const assignments = await safely('Ödevler', () => client.assignments(lmsIds), []);
  const forums = await safely('Duyurular', () => client.newsForums(lmsIds), []);
  const discussions: { lmsCourseId: number; discussion: Awaited<ReturnType<MoodleClient['discussions']>>[number] }[] = [];
  for (const forum of forums) {
    const list = await safely('Duyurular', () => client.discussions(forum.id, info.functions), []);
    for (const discussion of list) discussions.push({ lmsCourseId: forum.course, discussion });
  }
  const events = await safely('Ders takvimi', () => client.courseEvents(lmsIds, now - 86_400, now + LMS_HORIZON_DAYS * 86_400), []);

  const items = collectItems({ siteUrl: credentials.siteUrl, courseByLms, assignments, discussions, events, now, today, timeZone });
  return { items, client };
}

export async function syncUpdates(deps: SyncDeps): Promise<LmsSyncResponse> {
  const { store, today, timeZone, log } = deps;
  const credentials = deps.credentials;
  // A calendar is read before the courses are looked at: a course it names for the first time becomes matchable.
  let calendar: CalendarEvent[] = [];
  if (credentials.source === 'calendar') {
    calendar = await readCalendar(deps.fetch, credentials.calendarUrl, timeZone).catch((error) => refuseCalendar(store, error));
    await keepCalendarCourses(store, calendar);
  }

  const matched = await store.matchedCourses();
  const empty: LmsSyncResponse = { scanned: 0, added: 0, updated: 0, files: 0, deferred: 0, modelFailed: false, matchedCourses: matched.length, notes: [] };
  if (matched.length === 0) {
    await store.markSync({ found: 0, error: null });
    return { ...empty, notes: ['Henüz eşleştirilmiş ders yok: derslerini Moodle\'daki derslerle eşleştir.'] };
  }

  const notes = new Set<string>();
  const now = Math.floor(Date.now() / 1000);
  const courseByLms = new Map(matched.map((course) => [course.lmsCourseId, course.id]));
  const read =
    credentials.source === 'calendar'
      ? { items: collectCalendarItems({ siteUrl: credentials.siteUrl, courseByLms, events: calendar, now, today, timeZone }), client: null }
      : await readThroughKey(deps, credentials, courseByLms, now, notes);
  const client = read.client;
  // Attendance sessions are left out before anything is stored or read, unless the student wants them.
  const showAttendance = (await store.link())?.show_attendance ?? false;
  const items = showAttendance ? read.items : read.items.filter((item) => !isAttendance(item));
  // A calendar names every course; the ones left unmatched are said out loud, not skipped in silence.
  if (credentials.source === 'calendar') {
    const unmatched = unmatchedCalendarCourses({ courseByLms, events: calendar, now, today, timeZone, showAttendance });
    if (unmatched.length > 0) notes.add(unmatchedNote(unmatched));
  }
  const known = await store.known(items.map((item) => item.externalId));
  const diff = diffItems(items, known);

  // A changed update the student dismissed stays dismissed and keeps its old clock: brought back
  // from "Yoksayılanlar", the next sync reads it again with what Moodle says now.
  const toRead = readingOrder<{ item: IncomingItem; known: KnownEvent | null }>(
    [...diff.fresh.map((item) => ({ item, known: null })), ...diff.changed.filter(({ known: seen }) => seen.status !== 'dismissed')],
    today,
  );
  const reading = toRead.slice(0, LMS_MAX_READ);
  const deferred = toRead.length - reading.length;

  // The teacher's files: downloaded, kept in the library, their text layer read (free).
  const textStore = new FileTextStore(deps.service, deps.userId);
  let downloads = MAX_DOWNLOADS;
  let keptFiles = 0;
  const readerItems: ReaderItem[] = [];
  const filesOf = new Map<string, LmsFile[]>();
  for (const { item, known: seen } of reading) {
    const files: LmsFile[] = [];
    const readerFiles: ReaderFile[] = [];
    for (const file of item.files.slice(0, 6)) {
      const mime = keepable(file);
      let attachmentId: string | null = null;
      let text: string | null = null;
      if (client && mime && downloads > 0 && files.filter((kept) => kept.attachmentId !== null).length < LMS_MAX_FILES) {
        downloads--;
        try {
          const downloaded = await client.download(file.fileurl);
          if (downloaded.mimeType && /json|html|xml/.test(downloaded.mimeType)) throw new Error(`not a file: ${downloaded.mimeType}`);
          const sha256 = await sha256Hex(downloaded.bytes);
          attachmentId = await store.keepFile({ bytes: downloaded.bytes, mimeType: mime, filename: file.filename, courseId: item.courseId, sha256 });
          if (attachmentId) keptFiles++;
          if (mime === 'application/pdf') {
            const read = await readStoredFile(
              textStore,
              { bytes: downloaded.bytes, mimeType: mime, filename: file.filename },
              {
                noHandwriting: true,
                allowOcr: false,
                llm: () => {
                  throw new Error('no scan during a sync');
                },
              },
            );
            text = read.text || null;
          }
        } catch (error) {
          log.info('lms_file_failed', { message: error instanceof Error ? error.message : String(error) });
        }
      }
      let url: string | null = null;
      try {
        url = browserFileUrl(file.fileurl);
      } catch {
        url = null;
      }
      files.push({ name: file.filename.slice(0, 200), mime: file.mimetype, size: file.filesize, url, attachmentId });
      readerFiles.push({ attachmentId, name: file.filename, text });
    }
    readerItems.push({ item, files: readerFiles, previous: seen });
    filesOf.set(item.externalId, files);
  }

  let modelFailed = false;
  if (readerItems.length > 0) {
    const context = await loadReaderContext(deps.user, today, matched);
    const prompt = buildReadingPrompt(readerItems, context);
    let answer: LmsReading | null = null;
    try {
      const settings = await readUserLlmSettings(deps.service, deps.userId);
      const env = getEnv();
      const llm = createLlmProvider(
        { ...env, LLM_TIMEOUT_MS: Math.min(env.LLM_TIMEOUT_MS, READING_TIMEOUT_MS) },
        settings.model,
        settings.apiKey,
        quickEffort(settings.effort),
      );
      const result = await llm.generateStructured({
        system: READING_SYSTEM,
        user: prompt.user,
        schema: LmsReadingSchema,
        schemaName: 'lms_reading',
        salvage: salvageWith(LmsReadingSchema),
        maxOutputTokens: Math.min(env.LLM_MAX_OUTPUT_TOKENS, 6000),
      });
      answer = result.data;
      log.info('lms_read', { model: result.model, items: readerItems.length, answered: answer.items.length });
    } catch (error) {
      // An account without a key asks no model: the suggestions come from the
      // calendar itself, which is how it is meant to work there, not a failure.
      if (error instanceof LlmError && error.missingKey) log.info('lms_read_without_model', { items: readerItems.length });
      else {
        modelFailed = true;
        log.error('lms_reading_failed', { message: error instanceof Error ? error.message : String(error) });
      }
    }
    const proposals = proposalsFrom(answer, prompt, context);
    for (const entry of readerItems) {
      const proposal = proposals.get(entry.item.externalId);
      if (!proposal) continue;
      await store.saveEvent(entry.item, proposal, filesOf.get(entry.item.externalId) ?? [], entry.previous);
    }
  }

  const added = reading.filter((entry) => entry.known === null).length;
  const updated = reading.length - added;
  const noteList = [...notes];
  // What waits is said before anything else: the student only has to press "Tara" again.
  if (deferred > 0) noteList.unshift(`Sırada ${deferred} kayıt daha var (daha ileri tarihli): "Tara"ya bir daha basınca okunur.`);
  if (modelFailed && readerItems.length > 0) noteList.unshift('Model şu an yanıt vermedi; öneriler model olmadan çıkarıldı (ödevler yine ödev olarak önerilir).');
  await store.markSync({ found: added + updated, error: modelFailed ? 'Model yanıt vermedi; öneriler model olmadan çıkarıldı.' : ([...notes][0] ?? null) });
  return {
    scanned: items.length,
    added,
    updated,
    files: keptFiles,
    deferred,
    modelFailed,
    matchedCourses: matched.length,
    notes: noteList.slice(0, 6),
  };
}
