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
  type LmsLoginType,
  type LmsProbeResponse,
  LmsRequestSchema,
  type LmsStatusResponse,
} from '../_shared/contracts/lms.contract.ts';
import { localDateIn } from '../_shared/domain/capacity.ts';
import { diffInDays } from '../_shared/domain/dates.ts';
import { defaultLaunchUrl, normalizeSiteUrl, parseCalendarUrl, parseLaunchToken } from '../_shared/domain/lms.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient, type TypedClient } from '../_shared/supabase.ts';
import { readCalendar } from './calendar.ts';
import {
  describeMoodleError,
  type Fetch,
  loginForToken,
  MoodleClient,
  MoodleError,
  publicConfig,
  siteCheck,
} from './moodle.ts';
import { type LinkRow, LmsStore, storedCourses } from './store.ts';
import { DEV_HOSTS, keepCalendarCourses, moodleRefusal, refuseCalendar, runApply, runSync, schoolFetch } from './sync.ts';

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
    const safeFetch = schoolFetch();
    const radar = { store, service, user: userClient, userId, log };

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
        const { today, timeZone } = await checkedToday(service, userId, body.today);
        return jsonResponse(await runSync(radar, today, timeZone, safeFetch));
      }

      case 'apply': {
        const { today } = await checkedToday(service, userId, body.today);
        return jsonResponse(await runApply(radar, today, body.eventIds, 'okul-radari'));
      }
    }
  }),
);
