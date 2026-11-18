// POST /functions/v1/lms-sync — Okul radarı (the student's Moodle)
//   { action: 'probe', siteUrl }                      → how the site wants its users to log in
//   { action: 'login', siteUrl, username, password }  → the Moodle app's key, into Vault (password never kept)
//   { action: 'connect', siteUrl, token }             → a key brought from the school's SSO, into Vault
//   { action: 'calendar', url }                       → Moodle's calendar export link, read once, into Vault
//   { action: 'status' } / { action: 'courses' }      → the connection, the courses Moodle lists
//   { action: 'sync', today }                         → new/changed updates of the matched courses, read and kept
//   { action: 'apply', today, eventIds }              → the ticked suggestions, as one "/okul" check-in
//
// The study side of the glass wall: it reads and writes study rows only, and
// changes the plan only through the check-in planner, on the student's tick.
// The key goes from Moodle straight into Vault (set_lms_credentials) and is
// read back only here (read_lms_credentials, service role); it never reaches
// the app and only ever travels to its own site. A calendar link
// (set_lms_calendar) is kept the same way and only ever fetched as it is: a
// school that refuses the app's key from outside servers still serves the
// calendar it hands out for Google or Outlook.
import { type IsoDate } from '../_shared/contracts/enums.contract.ts';
import {
  LMS_HORIZON_DAYS,
  LMS_MAX_FILES,
  LMS_MAX_READ,
  type LmsApplyResponse,
  type LmsFile,
  type LmsLoginType,
  type LmsProbeResponse,
  type LmsReading,
  LmsReadingSchema,
  LmsRequestSchema,
  type LmsStatusResponse,
  type LmsSyncResponse,
} from '../_shared/contracts/lms.contract.ts';
import { localDateIn } from '../_shared/domain/capacity.ts';
import { addDays, diffInDays } from '../_shared/domain/dates.ts';
import { browserFileUrl, defaultLaunchUrl, isAttendance, normalizeSiteUrl, parseCalendarUrl, parseLaunchToken } from '../_shared/domain/lms.ts';
import { effortRank, type ReasoningEffort } from '../_shared/domain/reasoning-effort.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { FileTextStore, readStoredFile, sha256Hex } from '../_shared/files/file-text.ts';
import { createHandler, jsonResponse, type Logger, readJson } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient, type TypedClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { salvageWith } from '../daily-checkin/salvage.ts';
import { applyEvents } from './apply.ts';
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
import {
  describeMoodleError,
  type Fetch,
  loginForToken,
  makeSafeFetch,
  MoodleClient,
  MoodleError,
  publicConfig,
  siteCheck,
} from './moodle.ts';
import { buildReadingPrompt, proposalsFrom, type ReaderContext, type ReaderFile, type ReaderItem, READING_SYSTEM } from './reader.ts';
import { type Credentials, type LinkRow, LmsStore, storedCourses } from './store.ts';

const READING_TIMEOUT_MS = 75_000;
/** Teacher's files downloaded in one sync, all updates together. */
const MAX_DOWNLOADS = 10;

const quickEffort = (effort: ReasoningEffort | null): ReasoningEffort | null =>
  effort !== null && effortRank(effort) > effortRank('low') ? 'low' : effort;

const moodleRefusal = (error: unknown): unknown =>
  error instanceof MoodleError ? new HttpError('bad_request', describeMoodleError(error), { cause: error }) : error;

/** A calendar link Moodle no longer takes marks the connection broken, like a key that stopped working. */
async function refuseCalendar(store: LmsStore, error: unknown): Promise<never> {
  if (error instanceof MoodleError && error.code === 'calendar_auth') {
    await store.markSync({ found: null, error: describeMoodleError(error), disconnect: true });
  }
  throw moodleRefusal(error);
}

/** The calendar's courses joined to the ones it named before. */
async function keepCalendarCourses(store: LmsStore, events: readonly CalendarEvent[]): Promise<void> {
  await store.saveCourses(mergeCourses(storedCourses((await store.link())?.courses ?? []), calendarCourses(events)));
}

/** Local development only: a Moodle stand-in on a private address, over http. */
const DEV_HOSTS = Deno.env.get('LMS_ALLOW_PRIVATE_HOSTS') === 'true';

/** The site the student named, or a clear refusal. */
function siteOf(input: string): string {
  const site = normalizeSiteUrl(input, { allowHttp: DEV_HOSTS });
  if (!site && /^\s*http:\/\//i.test(input)) throw new HttpError('bad_request', 'Okul sitesine yalnızca güvenli adresle (https://) bağlanılır.');
  if (!site) throw new HttpError('bad_request', 'Geçerli bir Moodle adresi yaz (ör. https://lms.okul.edu.tr).');
  return site;
}

/** The site's own address when it names one on the same host; the student's otherwise. */
function sameSite(candidate: string | null | undefined, fallback: string): string {
  const normalized = candidate ? normalizeSiteUrl(candidate, { allowHttp: DEV_HOSTS }) : null;
  if (!normalized) return fallback;
  return new URL(normalized).host === new URL(fallback).host ? normalized : fallback;
}

async function probeSite(fetch: Fetch, site: string): Promise<LmsProbeResponse> {
  const config = await publicConfig(fetch, site);
  if (config) {
    const siteUrl = sameSite(config.siteUrl, site);
    const launch = config.launchUrl && new URL(config.launchUrl).host === new URL(siteUrl).host ? config.launchUrl : defaultLaunchUrl(siteUrl);
    return {
      siteUrl,
      siteName: config.siteName,
      loginType: config.loginType,
      launchUrl: launch,
      providers: config.providers,
      mobileService: config.mobileService,
      maintenance: config.maintenance,
    };
  }
  if (!(await siteCheck(fetch, site))) {
    throw new HttpError('bad_request', 'Bu adreste Moodle\'ın mobil servisi bulunamadı. Moodle\'ın ana sayfa adresini yaz (ör. https://lms.okul.edu.tr).');
  }
  return { siteUrl: site, siteName: null, loginType: 'app', launchUrl: defaultLaunchUrl(site), providers: [], mobileService: null, maintenance: null };
}

function statusOf(link: LinkRow | null, hasKey: boolean): LmsStatusResponse {
  const loginType = link?.login_type;
  return {
    connected: hasKey && link?.connected_at != null,
    source: link ? (link.source === 'calendar' ? 'calendar' : 'app') : null,
    siteUrl: link?.site_url ?? null,
    siteName: link?.site_name ?? null,
    fullname: link?.lms_fullname ?? null,
    loginType: loginType === 'app' || loginType === 'browser' || loginType === 'embedded' ? loginType : null,
    connectedAt: link?.connected_at ?? null,
    lastSyncAt: link?.last_sync_at ?? null,
    lastSyncError: link?.last_sync_error ?? null,
    courses: storedCourses(link?.courses ?? []),
  };
}

/** The student's calendar day: theirs, as long as it is within a day of the server's. */
async function checkedToday(service: TypedClient, userId: string, claimed: IsoDate): Promise<{ today: IsoDate; timeZone: string }> {
  const { data } = await service.from('profiles').select('timezone').eq('id', userId).maybeSingle();
  const timeZone = data?.timezone ?? 'UTC';
  const server = localDateIn(new Date().toISOString(), timeZone);
  return { today: Math.abs(diffInDays(server, claimed)) <= 1 ? claimed : server, timeZone };
}

Deno.serve(
  createHandler('lms-sync', async (req, { log, identify }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId, userClient } = await authenticate(req, env, service);
    identify(userId);
    const body = LmsRequestSchema.parse(await readJson(req));
    const store = new LmsStore(service, userId);
    const safeFetch = makeSafeFetch(fetch as Fetch, { allowPrivate: DEV_HOSTS });

    /** Checks a key against its site and keeps it: the one way into Vault. */
    const connectWith = async (siteUrl: string, token: string, privateToken: string | null, loginType: LmsLoginType) => {
      const client = new MoodleClient(safeFetch, siteUrl, token);
      const info = await client.siteInfo().catch((error) => {
        throw moodleRefusal(error);
      });
      const site = sameSite(info.siteUrl, siteUrl);
      const courses = await client.userCourses(info.userId).catch(() => []);
      await store.saveCredentials({
        siteUrl: site,
        token,
        privateToken,
        siteName: info.siteName,
        loginType,
        lmsUserId: info.userId,
        fullname: info.fullname,
      });
      await store.saveCourses(courses);
      log.info('lms_connected', { loginType, courses: courses.length, functions: info.functions.size });
      return statusOf(await store.link(), true);
    };

    switch (body.action) {
      case 'probe': {
        await enforceRateLimit(service, userId, 'lms_connect');
        try {
          return jsonResponse(await probeSite(safeFetch, siteOf(body.siteUrl)));
        } catch (error) {
          throw moodleRefusal(error);
        }
      }

      case 'login': {
        await enforceRateLimit(service, userId, 'lms_connect');
        const site = siteOf(body.siteUrl);
        const config = await publicConfig(safeFetch, site).catch(() => null);
        const siteUrl = sameSite(config?.siteUrl, site);
        // The password goes to the school's own token page and nowhere else.
        const token = await loginForToken(safeFetch, siteUrl, body.username, body.password).catch((error) => {
          throw moodleRefusal(error);
        });
        return jsonResponse(await connectWith(siteUrl, token.token, token.privateToken, config?.loginType ?? 'app'));
      }

      case 'connect': {
        await enforceRateLimit(service, userId, 'lms_connect');
        const site = siteOf(body.siteUrl);
        const parsed = parseLaunchToken(body.token);
        if (!parsed) {
          throw new HttpError(
            'bad_request',
            'Yapıştırdığın metinde Moodle anahtarı bulunamadı. "moodlemobile://token=…" ile başlayan bağlantının tamamını kopyala.',
          );
        }
        const config = await publicConfig(safeFetch, site).catch(() => null);
        const siteUrl = sameSite(config?.siteUrl, site);
        return jsonResponse(await connectWith(siteUrl, parsed.token, parsed.privateToken, config?.loginType ?? 'browser'));
      }

      case 'calendar': {
        await enforceRateLimit(service, userId, 'lms_connect');
        const link = parseCalendarUrl(body.url, { allowHttp: DEV_HOSTS });
        if (!link) {
          throw new HttpError(
            'bad_request',
            'Bu bir Moodle takvim bağlantısı değil. Moodle\'da Takvim → "Takvimi dışa aktar" sayfasında "Takvim URL\'sini al" ile verilen adresin tamamını yapıştır.',
          );
        }
        // Read once before it is kept: a link Moodle refuses never reaches Vault.
        const events = await readCalendar(safeFetch, link.url, 'UTC').catch((error) => {
          throw moodleRefusal(error);
        });
        const config = await publicConfig(safeFetch, link.siteUrl).catch(() => null);
        await store.saveCalendar({ siteUrl: link.siteUrl, calendarUrl: link.url, lmsUserId: link.lmsUserId, siteName: config?.siteName ?? null });
        await keepCalendarCourses(store, events);
        log.info('lms_calendar_connected', { events: events.length });
        return jsonResponse(statusOf(await store.link(), true));
      }

      case 'status': {
        const [link, credentials] = await Promise.all([store.link(), store.credentials()]);
        return jsonResponse(statusOf(link, credentials !== null));
      }

      case 'courses': {
        const credentials = await store.credentials();
        if (!credentials) throw new HttpError('conflict', 'Moodle bağlı değil. Önce okul hesabını bağla.');
        if (credentials.source === 'calendar') {
          const events = await readCalendar(safeFetch, credentials.calendarUrl, 'UTC').catch((error) => refuseCalendar(store, error));
          await keepCalendarCourses(store, events);
          return jsonResponse(statusOf(await store.link(), true));
        }
        const client = new MoodleClient(safeFetch, credentials.siteUrl, credentials.token);
        try {
          const info = await client.siteInfo();
          await store.saveCourses(await client.userCourses(info.userId));
        } catch (error) {
          if (error instanceof MoodleError && ['invalidtoken', 'accessexception'].includes(error.code)) {
            await store.markSync({ found: null, error: describeMoodleError(error), disconnect: true });
          }
          throw moodleRefusal(error);
        }
        return jsonResponse(statusOf(await store.link(), true));
      }

      case 'sync': {
        const credentials = await store.credentials();
        if (!credentials) throw new HttpError('conflict', 'Moodle bağlı değil. Önce okul hesabını bağla.');
        await enforceRateLimit(service, userId, 'lms_sync');
        const { today, timeZone } = await checkedToday(service, userId, body.today);
        const started = Date.now();
        const result = await syncUpdates({ store, user: userClient, service, userId, credentials, today, timeZone, fetch: safeFetch, log });
        log.info('lms_synced', { ...result, notes: result.notes.length, ms: Date.now() - started });
        return jsonResponse(result);
      }

      case 'apply': {
        const { today } = await checkedToday(service, userId, body.today);
        const events = await store.forApply(body.eventIds);
        if (events.length === 0) throw new HttpError('conflict', 'Seçilen güncellemeler zaten uygulanmış ya da yoksayılmış.');
        await enforceRateLimit(service, userId, 'checkin');
        const files = await store.fileNames(events.flatMap((event) => event.attachmentIds));
        const outcome = await applyEvents({ service, user: userClient, userId, model: 'okul-radari' }, today, events, files);
        // Homework the planner could not place stays in the inbox, said so in the result.
        const unplaced = new Set(outcome.unplaced);
        for (const event of events) {
          if (unplaced.has(event.id)) continue;
          await store.markApplied(event.id, outcome.dailyLogId!, outcome.tasksByEvent.get(event.id) ?? []);
        }
        log.info('lms_applied', { events: events.length, unplaced: unplaced.size, created: outcome.createdTaskIds.length, filed: outcome.filed });
        const { tasksByEvent: _, unplaced: __, ...response } = outcome;
        return jsonResponse(response satisfies LmsApplyResponse);
      }
    }
  }),
);

// ---------------------------------------------------------------------------
// The sync
// ---------------------------------------------------------------------------

interface SyncDeps {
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
      .in('source', ['homework', 'ai_attachment'])
      .in('status', ['pending', 'in_progress'])
      .is('parent_task_id', null)
      .gte('due_date', addDays(today, -7))
      .order('due_date', { ascending: true })
      .limit(40),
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

async function syncUpdates(deps: SyncDeps): Promise<LmsSyncResponse> {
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
      modelFailed = true;
      log.error('lms_reading_failed', { message: error instanceof Error ? error.message : String(error) });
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
