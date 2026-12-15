import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { LmsReadingSchema } from '../_shared/contracts/lms.contract.ts';
import { calendarCourseId } from '../_shared/domain/lms.ts';
import { HttpError } from '../_shared/errors.ts';
import { cameToNothing, mergeChanges, OKUL_PREFIX } from './apply.ts';
import {
  calendarCourses,
  calendarKind,
  collectCalendarItems,
  mergeCourses,
  parseIcs,
  readCalendar,
  unmatchedCalendarCourses,
  unmatchedNote,
} from './calendar.ts';
import { collectItems, diffItems, type IncomingItem, keepable, readingOrder } from './collect.ts';
import { describeMoodleError, flattenParams, isPrivateHost, loginForToken, makeSafeFetch, MoodleClient, MoodleError, publicConfig } from './moodle.ts';
import { buildReadingPrompt, fallbackTopic, findDuplicateHomework, homeworkTitleSimilarity, proposalsFrom, type ReaderContext, type ReaderItem } from './reader.ts';

const SITE = 'https://lms.okul.edu.tr';
const TOKEN = '0123456789abcdef0123456789abcdef';

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });

function fakeMoodle(routes: Record<string, Handler>) {
  const calls: { url: URL; body: string }[] = [];
  const fetch = async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    calls.push({ url, body: init.body ? String(init.body) : '' });
    const key = url.searchParams.get('wsfunction') ?? url.pathname;
    const handler = routes[key];
    return handler ? await handler(url, init) : new Response('not found', { status: 404 });
  };
  return { fetch, calls };
}

// ---------------------------------------------------------------------------
// moodle.ts
// ---------------------------------------------------------------------------

Deno.test('isPrivateHost: yerel ağ ve meta veri adresleri', () => {
  for (const host of ['localhost', '127.0.0.1', '10.1.2.3', '192.168.1.5', '172.20.0.1', '169.254.169.254', 'db.internal', '[::1]']) {
    assertEquals(isPrivateHost(host), true, host);
  }
  for (const host of ['lms.okul.edu.tr', '193.140.1.1', '172.32.0.1']) assertEquals(isPrivateHost(host), false, host);
});

Deno.test('safeFetch: http ve özel adresleri reddeder, yönlendirmeyi denetler', async () => {
  const seen: string[] = [];
  const inner = async (input: string | URL): Promise<Response> => {
    const url = new URL(String(input));
    seen.push(url.toString());
    if (url.hostname === 'lms.okul.edu.tr') return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } });
    return new Response('ok');
  };
  const safe = makeSafeFetch(inner);
  await assertRejects(() => safe('http://lms.okul.edu.tr/x'), HttpError);
  await assertRejects(() => safe('https://10.0.0.1/x'), HttpError);
  // The redirect to the metadata service is refused before it is fetched.
  await assertRejects(() => safe('https://lms.okul.edu.tr/x'), HttpError);
  assertEquals(seen, ['https://lms.okul.edu.tr/x']);
});

Deno.test('flattenParams: Moodle REST dizileri ve nesneleri', () => {
  const params = flattenParams({ courseids: [3, 7], events: { courseids: [3] }, options: { userevents: false } });
  assertEquals([...params.entries()], [
    ['courseids[0]', '3'],
    ['courseids[1]', '7'],
    ['events[courseids][0]', '3'],
    ['options[userevents]', '0'],
  ]);
});

Deno.test('publicConfig: giriş türü, SSO sağlayıcıları ve gerçek adres', async () => {
  const moodle = fakeMoodle({
    '/lib/ajax/service-nologin.php': () =>
      json([
        {
          error: false,
          data: {
            wwwroot: 'http://lms.okul.edu.tr',
            httpswwwroot: 'https://lms.okul.edu.tr',
            sitename: 'Okul LMS',
            typeoflogin: 2,
            launchurl: 'https://lms.okul.edu.tr/admin/tool/mobile/launch.php',
            identityproviders: [{ name: 'Microsoft', url: 'https://lms.okul.edu.tr/auth/oauth2/login.php?id=3&wantsurl=x' }],
            enablemobilewebservice: 1,
            maintenanceenabled: 0,
          },
        },
      ]),
  });
  const config = await publicConfig(moodle.fetch, SITE);
  assertEquals(config, {
    siteUrl: SITE,
    siteName: 'Okul LMS',
    loginType: 'browser',
    launchUrl: `${SITE}/admin/tool/mobile/launch.php`,
    providers: [{ id: 3, name: 'Microsoft' }],
    mobileService: true,
    maintenance: null,
  });
  // Not a Moodle site: null, and the caller falls back to token.php's check.
  assertEquals(await publicConfig(fakeMoodle({}).fetch, SITE), null);
});

Deno.test('loginForToken: anahtar ya da Moodle\'ın ret kodu; şifre yalnızca token.php\'ye', async () => {
  const moodle = fakeMoodle({
    '/login/token.php': (_url, init) => {
      const form = new URLSearchParams(String(init.body));
      return form.get('password') === 'doğru' && form.get('service') === 'moodle_mobile_app'
        ? json({ token: TOKEN, privatetoken: 'Priv4teToken' })
        : json({ error: 'Invalid login', errorcode: 'invalidlogin' });
    },
  });
  assertEquals(await loginForToken(moodle.fetch, SITE, 'ogrenci', 'doğru'), { token: TOKEN, privateToken: 'Priv4teToken' });
  const error = await assertRejects(() => loginForToken(moodle.fetch, SITE, 'ogrenci', 'yanlış'), MoodleError);
  assertEquals(error.code, 'invalidlogin');
  assertEquals(moodle.calls.every((call) => call.url.pathname === '/login/token.php'), true);
});

Deno.test('MoodleClient: hata zarfı, ödevler, duyurular, anahtar yalnızca kendi sitesine', async () => {
  const moodle = fakeMoodle({
    core_webservice_get_site_info: () => json({ sitename: 'Okul', userid: 42, fullname: 'Öğrenci', siteurl: SITE, functions: [{ name: 'mod_forum_get_forum_discussions' }] }),
    mod_assign_get_assignments: () =>
      json({
        courses: [
          {
            id: 7,
            assignments: [
              {
                id: 11,
                cmid: 90,
                course: 7,
                name: 'Homework 3',
                intro: '<p>Problems 1-8</p>',
                duedate: 1_800_000_000,
                timemodified: 1_799_000_000,
                introattachments: [{ filename: 'hw3.pdf', fileurl: `${SITE}/webservice/pluginfile.php/1/hw3.pdf`, mimetype: 'application/pdf', filesize: 1000 }],
              },
            ],
          },
        ],
      }),
    core_enrol_get_users_courses: () => json({ exception: 'webservice_access_exception', errorcode: 'accessexception', message: 'Access control exception' }),
  });
  const client = new MoodleClient(moodle.fetch, SITE, TOKEN);
  const info = await client.siteInfo();
  assertEquals([info.userId, info.functions.has('mod_forum_get_forum_discussions')], [42, true]);
  const [assignment] = await client.assignments([7]);
  assertEquals([assignment?.name, assignment?.files[0]?.filename], ['Homework 3', 'hw3.pdf']);
  const refused = await assertRejects(() => client.userCourses(42), MoodleError);
  assertEquals(refused.code, 'accessexception');
  // The key never leaves for another host.
  await assertRejects(() => client.download('https://baska.site/pluginfile.php/1/x.pdf'), HttpError);
  assertEquals(moodle.calls.every((call) => call.body.includes(`wstoken=${TOKEN}`)), true);
});

Deno.test('MoodleClient: okulun engeli kendi sözleriyle gelir, adres hatası sanılmaz', async () => {
  const note = 'Bu istek okul tarafından bilinçli olarak engellenmiştir.';
  const moodle = fakeMoodle({
    core_webservice_get_site_info: () => new Response(note, { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } }),
    core_enrol_get_users_courses: () => new Response('<html><body>Forbidden</body></html>', { status: 403, headers: { 'content-type': 'text/html' } }),
    mod_assign_get_assignments: () => new Response('<html>Bir sayfa</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
  });
  const client = new MoodleClient(moodle.fetch, SITE, TOKEN);
  const blocked = await assertRejects(() => client.siteInfo(), MoodleError);
  assertEquals([blocked.code, describeMoodleError(blocked)], ['blocked', `Okul bu isteği engelledi. Okulun mesajı: "${note}"`]);
  const page = await assertRejects(() => client.userCourses(42), MoodleError);
  assertEquals([page.code, page.message], ['blocked', '']);
  const notMoodle = await assertRejects(() => client.assignments([7]), MoodleError);
  assertEquals(notMoodle.code, 'not_json');
});

// ---------------------------------------------------------------------------
// collect.ts
// ---------------------------------------------------------------------------

const NOW = Date.UTC(2026, 10, 3, 9, 0) / 1000; // 3 Nov 2026, 12:00 in Istanbul
const day = 86_400;

Deno.test('collectItems: geçmiş teslimler ve eski duyurular dışarıda, gece yarısı teslim önceki gün', () => {
  const items = collectItems({
    siteUrl: SITE,
    courseByLms: new Map([[7, 'course-physics']]),
    assignments: [
      { id: 1, cmid: 10, course: 7, name: 'HW 3', intro: '', duedate: Date.UTC(2026, 10, 9, 21, 0) / 1000, allowsubmissionsfromdate: 0, timemodified: NOW - day, files: [] },
      { id: 2, cmid: 11, course: 7, name: 'HW 1', intro: '', duedate: NOW - 3 * day, allowsubmissionsfromdate: 0, timemodified: NOW - 20 * day, files: [] },
      { id: 3, cmid: 12, course: 99, name: 'Başka ders', intro: '', duedate: NOW + day, allowsubmissionsfromdate: 0, timemodified: NOW, files: [] },
    ],
    discussions: [
      { lmsCourseId: 7, discussion: { discussion: 50, subject: 'Vize ertelendi', message: '<p>2. Vize 18 Kasım</p>', created: NOW - day, modified: NOW - day, userfullname: 'Hoca', files: [] } },
      { lmsCourseId: 7, discussion: { discussion: 51, subject: 'Eski', message: 'x', created: NOW - 30 * day, modified: NOW - 30 * day, userfullname: null, files: [] } },
    ],
    events: [{ id: 70, name: 'Vize 1', description: '', courseid: 7, timestart: NOW + 10 * day, timemodified: NOW - day }],
    now: NOW,
    today: '2026-11-03',
    timeZone: 'Europe/Istanbul',
  });
  assertEquals(
    items.map((item) => [item.externalId, item.dueDay]),
    [
      ['assign:1', '2026-11-09'],
      ['post:50', null],
      ['event:70', '2026-11-13'],
    ],
  );
  assertEquals(items[1]?.body, 'Hoca: 2. Vize 18 Kasım');
  assertEquals(items[0]?.url, `${SITE}/mod/assign/view.php?id=10`);
});

Deno.test('diffItems: değişmeyen atlanır, değişen geri gelir', () => {
  const item = { externalId: 'assign:1', updatedAt: '2026-11-02T10:00:00.000Z' } as IncomingItem;
  const newer = { externalId: 'assign:2', updatedAt: '2026-11-03T10:00:00.000Z' } as IncomingItem;
  const fresh = { externalId: 'post:9', updatedAt: '2026-11-03T10:00:00.000Z' } as IncomingItem;
  const known = (updatedAtLms: string) => ({ id: 'x', updatedAtLms, status: 'applied' as const, revision: 1, appliedTaskIds: [], reverted: false, attachmentIds: [] });
  const diff = diffItems([item, newer, fresh], new Map([
    ['assign:1', known('2026-11-02T10:00:00+00:00')],
    ['assign:2', known('2026-11-02T10:00:00+00:00')],
  ]));
  assertEquals([diff.fresh.map((i) => i.externalId), diff.changed.map((c) => c.item.externalId), diff.unchanged], [['post:9'], ['assign:2'], 1]);
});

Deno.test('readingOrder: en yakın teslim önce, duyuru bugünün; eski değişiklik geride kalmaz', () => {
  const item = (externalId: string, dueDay: string | null, updatedAt: string) => ({ item: { externalId, dueDay, updatedAt } as IncomingItem });
  const order = readingOrder(
    [
      item('event:far', '2026-12-20', '2026-11-02T10:00:00Z'),
      item('event:next-week', '2026-11-10', '2026-09-20T10:00:00Z'),
      item('post:news', null, '2026-11-01T08:00:00Z'),
      item('event:tomorrow-new', '2026-11-04', '2026-11-03T09:00:00Z'),
      item('event:tomorrow-old', '2026-11-04', '2026-10-01T09:00:00Z'),
      item('assign:no-date', null, '2026-11-02T08:00:00Z'),
    ],
    '2026-11-03',
  );
  assertEquals(order.map((entry) => entry.item.externalId), [
    'assign:no-date',
    'post:news',
    'event:tomorrow-new',
    'event:tomorrow-old',
    'event:next-week',
    'event:far',
  ]);
});

Deno.test('keepable: PDF ve fotoğraf; Word dosyası Moodle\'da kalır', () => {
  assertEquals(keepable({ filename: 'hw3.PDF', fileurl: '', mimetype: null, filesize: 10 }), 'application/pdf');
  assertEquals(keepable({ filename: 'tahta.jpg', fileurl: '', mimetype: 'image/jpeg', filesize: 10 }), 'image/jpeg');
  assertEquals(keepable({ filename: 'rapor.docx', fileurl: '', mimetype: 'application/msword', filesize: 10 }), null);
  assertEquals(keepable({ filename: 'büyük.pdf', fileurl: '', mimetype: 'application/pdf', filesize: 30 * 1024 * 1024 }), null);
});

// ---------------------------------------------------------------------------
// reader.ts
// ---------------------------------------------------------------------------

const context: ReaderContext = {
  today: '2026-11-03',
  courses: [
    { id: 'course-physics', name: 'Fizik II', termStartDate: '2026-09-21' },
    { id: 'course-statics', name: 'Statik', termStartDate: null },
  ],
  topics: [
    { id: 'topic-coulomb', courseId: 'course-physics', title: 'Coulomb yasası', weekNumber: 1, position: 0 },
    { id: 'topic-gauss', courseId: 'course-physics', title: 'Gauss yasası', weekNumber: 4, position: 0 },
    { id: 'topic-later', courseId: 'course-physics', title: 'Manyetizma', weekNumber: 12, position: 0 },
  ],
  exams: [{ id: 'exam-statics-1', courseId: 'course-statics', title: 'Statik Vize 1', kind: 'midterm', date: '2026-11-12' }],
  homework: [],
};

const assignment: IncomingItem = {
  externalId: 'assign:11',
  kind: 'assignment',
  lmsCourseId: 7,
  courseId: 'course-physics',
  title: 'Homework 3',
  body: 'Problems 1-8 from chapter 23.',
  url: null,
  dueAt: '2026-11-10T20:59:00.000Z',
  dueDay: '2026-11-10',
  postedAt: null,
  updatedAt: '2026-11-02T10:00:00.000Z',
  files: [],
};
const announcement: IncomingItem = {
  ...assignment,
  externalId: 'post:50',
  kind: 'announcement',
  courseId: 'course-statics',
  title: 'Vize tarihi',
  body: 'Hoca: Vize 1 tarihi 15 Kasım olarak güncellendi.',
  dueAt: null,
  dueDay: null,
};
const items: ReaderItem[] = [
  { item: assignment, files: [{ attachmentId: 'file-hw3', name: 'hw3.pdf', text: '1. ... 8. ...' }], previous: null },
  { item: announcement, files: [], previous: null },
];

Deno.test('fallbackTopic: bugüne kadar işlenen son konu', () => {
  // 3 Nov 2026 is teaching week 7 for a term that started on 21 Sep.
  assertEquals(fallbackTopic('course-physics', context), 'topic-gauss');
  assertEquals(fallbackTopic('course-statics', context), null);
});

Deno.test('okuma: modelin cevabı kimliklere döner, Moodle teslim tarihi kazanır', () => {
  const prompt = buildReadingPrompt(items, context);
  assertEquals(prompt.user.includes('L1 · ASSIGNMENT'), true);
  assertEquals(prompt.user.includes('DUE: 2026-11-10'), true);
  assertEquals(prompt.user.includes('FILE F1 hw3.pdf'), true);
  const reading = LmsReadingSchema.parse({
    items: [
      {
        item: 'L1',
        summary: 'Fizik II Ödev 3: 23. bölümden 8 soru, teslim 10 Kasım.',
        plannedWork: [
          {
            topicId: 'K2',
            title: 'Ödev 3: Gauss yasası soruları',
            type: 'problem_set',
            problemCount: 8,
            isHomework: true,
            dueInDays: null,
            dueDate: '2026-11-11',
            instructions: null,
            subtasks: [],
            fileIds: ['F1'],
          },
        ],
        examChanges: [],
        examScopes: [],
      },
      {
        item: 'l2',
        summary: 'Statik Vize 1 tarihi 15 Kasım oldu.',
        plannedWork: [],
        examChanges: [{ action: 'update', examId: 'S1', courseId: null, kind: null, title: null, dateInDays: null, exactDate: '2026-11-15' }],
        examScopes: [],
      },
    ],
  });
  const proposals = proposalsFrom(reading, prompt, context);
  const homework = proposals.get('assign:11')!;
  assertEquals(homework.changes.plannedWork[0]?.topicId, 'topic-gauss');
  assertEquals(homework.changes.plannedWork[0]?.dueDate, '2026-11-10');
  assertEquals(homework.changes.plannedWork[0]?.fileIds, ['file-hw3']);
  assertEquals(homework.lines, ['Ödev olarak ekle: "Ödev 3: Gauss yasası soruları" · teslim 10 Kas Salı · hw3.pdf göreve bağlanır — boş kapasiteye göre günlere bölünür (~10 dk/gün).']);
  const exam = proposals.get('post:50')!;
  assertEquals(exam.changes.examChanges, [
    { action: 'update', examId: 'exam-statics-1', courseId: null, kind: null, title: null, dateInDays: null, exactDate: '2026-11-15' },
  ]);
  assertEquals(exam.lines, ['"Statik Vize 1" tarihini 15 Kas Pazar yap (şu an 12 Kas Perşembe).']);
});

Deno.test('okuma: model yoksa ödev yine ödev, duyuru bilgi olarak', () => {
  const prompt = buildReadingPrompt(items, context);
  const proposals = proposalsFrom(null, prompt, context);
  const homework = proposals.get('assign:11')!;
  assertEquals(homework.summary, '"Homework 3" ödevi, teslim 10 Kas Salı.');
  assertEquals(homework.changes.plannedWork[0]?.title, 'Homework 3');
  assertEquals(homework.changes.plannedWork[0]?.topicId, 'topic-gauss');
  const info = proposals.get('post:50')!;
  assertEquals([info.summary, info.lines], ['Vize 1 tarihi 15 Kasım olarak güncellendi.', []]);
});

Deno.test('okuma: uydurma kimlikler düşer; uygulanmış ödevin değişikliği nota döner', () => {
  const changed: ReaderItem = {
    item: { ...assignment, updatedAt: '2026-11-03T08:00:00.000Z', dueDay: '2026-11-12' },
    files: [],
    previous: { id: 'e1', updatedAtLms: '2026-11-02T10:00:00Z', status: 'applied', revision: 1, appliedTaskIds: ['task-hw3'], reverted: false, attachmentIds: [] },
  };
  const prompt = buildReadingPrompt([changed, items[1]!], context);
  const reading = LmsReadingSchema.parse({
    items: [
      { item: 'L1', summary: 'Teslim 12 Kasım\'a uzatıldı.', plannedWork: [], examChanges: [], examScopes: [] },
      {
        item: 'L2',
        summary: 'x',
        plannedWork: [],
        examChanges: [{ action: 'update', examId: 'S9', courseId: null, kind: null, title: null, dateInDays: null, exactDate: '2026-11-15' }],
        examScopes: [{ examId: 'S1', fromWeek: 1, untilWeek: 6, topicIds: ['K99'], replace: true }],
      },
    ],
  });
  const proposals = proposalsFrom(reading, prompt, context);
  const note = proposals.get('assign:11')!;
  assertEquals(note.changes.plannedWork, []);
  assertEquals(note.changes.taskNotes, [{ taskId: 'task-hw3', body: "Okuldan güncelleme: Teslim 12 Kasım'a uzatıldı. Teslim: 12 Kas Perşembe." }]);
  const exam = proposals.get('post:50')!;
  assertEquals(exam.changes.examChanges, []);
  assertEquals(exam.changes.examScopes, [{ examId: 'exam-statics-1', fromWeek: 1, untilWeek: 6, topicIds: [], replace: true }]);
  assertEquals(exam.lines, ['"Statik Vize 1" kapsamını 1–6. haftalar yap.']);
});

// ---------------------------------------------------------------------------
// apply.ts
// ---------------------------------------------------------------------------

Deno.test('cameToNothing: yalnızca yeni iş öneren ve göreve dönüşmeyen güncelleme uygulanmış sayılmaz', () => {
  const work = { topicId: 'k1', title: 'Yaz: Conclusion', type: 'concept_review', problemCount: null, isHomework: true, dueInDays: null, dueDate: '2026-11-08', instructions: null, subtasks: [], replacesTaskIds: [], fileIds: [] };
  const exam = { action: 'insert', examId: null, courseId: 'c1', kind: 'quiz', title: 'Quiz 3', dateInDays: null, exactDate: '2026-11-12' };
  const event = (changes: Record<string, unknown>) => ({
    id: 'e1',
    title: 'Conclusion - Paragraph 4',
    courseName: 'English II',
    proposal: { summary: 's', lines: [], changes: { plannedWork: [], examChanges: [], examScopes: [], taskNotes: [], ...changes } },
  });
  assertEquals(
    [
      cameToNothing(event({ plannedWork: [work] }), []),
      cameToNothing(event({ plannedWork: [work] }), ['t1']),
      // The exam change was applied: the update did something.
      cameToNothing(event({ plannedWork: [work], examChanges: [exam] }), []),
      // For reading only: nothing was asked of the planner.
      cameToNothing(event({}), []),
      cameToNothing({ ...event({}), proposal: { broken: true } }, []),
    ],
    [true, false, false, false, false],
  );
});

Deno.test('mergeChanges: seçilenler tek değerlendirmede, bozuk öneri atlanır', () => {
  const prompt = buildReadingPrompt(items, context);
  const proposals = proposalsFrom(null, prompt, context);
  const merged = mergeChanges([
    { id: 'e1', title: 'Homework 3', courseName: 'Fizik II', proposal: proposals.get('assign:11') },
    { id: 'e2', title: 'Bozuk', courseName: null, proposal: { summary: 1 } },
  ]);
  assertEquals(merged.changes.plannedWork.length, 1);
  assertEquals([...merged.titlesByEvent.entries()], [['e1', ['Homework 3']]]);
  assertEquals(OKUL_PREFIX.startsWith('/'), true);
});

// ---------------------------------------------------------------------------
// calendar.ts
// ---------------------------------------------------------------------------

const ICS = [
  'BEGIN:VCALENDAR',
  'METHOD:PUBLISH',
  'PRODID:-//Moodle Pty Ltd//NONSGML Moodle Version 2024100700//EN',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:501@lms.okul.edu.tr',
  'SUMMARY:Homework 3 is due',
  'DESCRIPTION:Solve problems 1-8 from chapter 23\\, show your work.\\nUpload a ',
  ' single PDF.',
  'CLASS:PUBLIC',
  'LAST-MODIFIED:20261101T090000Z',
  'DTSTAMP:20261103T090000Z',
  'DTSTART:20261109T205900Z',
  'DTEND:20261109T205900Z',
  'CATEGORIES:PHYS 102.A',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:502@lms.okul.edu.tr',
  'SUMMARY:Quiz 4 opens',
  'LAST-MODIFIED:20261101T090000Z',
  'DTSTART:20261110T060000Z',
  'CATEGORIES:PHYS 102.A',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:503@lms.okul.edu.tr',
  'SUMMARY:Quiz 4 closes',
  'LAST-MODIFIED:20261102T090000Z',
  'DTSTART:20261112T120000Z',
  'CATEGORIES:PHYS 102.A',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:504@lms.okul.edu.tr',
  'SUMMARY:Midterm 2',
  'DESCRIPTION:Chapters 21-25',
  'DTSTART:20261118T070000Z',
  'CATEGORIES:MATH 201',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:505@lms.okul.edu.tr',
  'SUMMARY:Homework 2 is due',
  'DTSTART:20261020T205900Z',
  'CATEGORIES:PHYS 102.A',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:506@lms.okul.edu.tr',
  'SUMMARY:Dişçi randevusu',
  'DTSTART:20261110T080000Z',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:507@lms.okul.edu.tr',
  'SUMMARY:Lab report due',
  'DTSTART;VALUE=DATE:20261115',
  'CATEGORIES:CHEM 105\\, Sec 2',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:not-moodle@example.com',
  'SUMMARY:Bir başka takvim',
  'DTSTART:20261110T080000Z',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

Deno.test('parseIcs: katlanmış satırlar, kaçışlar, UTC ve tüm gün; Moodle kimliği olmayan atlanır', () => {
  const events = parseIcs(ICS, 'Europe/Istanbul');
  assertEquals(events.map((event) => event.id), [501, 502, 503, 504, 505, 506, 507]);
  assertEquals(events[0], {
    id: 501,
    summary: 'Homework 3 is due',
    description: 'Solve problems 1-8 from chapter 23, show your work.\nUpload a single PDF.',
    course: 'PHYS 102.A',
    start: Date.UTC(2026, 10, 9, 20, 59) / 1000,
    allDay: null,
    modified: Date.UTC(2026, 10, 1, 9, 0) / 1000,
  });
  assertEquals([events[5]?.course, events[6]?.course, events[6]?.allDay], [null, 'CHEM 105, Sec 2', '2026-11-15']);
});

Deno.test('calendarKind: teslim ödevdir, açılış atlanır, gerisi takvim', () => {
  assertEquals(
    ['Homework 3 is due', 'Lab report due', 'Proje son teslim tarihi', 'Quiz 4 opens', 'Workshop (submissions open)', 'Quiz 4 closes', 'Overdue fees'].map(
      calendarKind,
    ),
    ['assignment', 'assignment', 'assignment', null, null, 'event', 'event'],
  );
});

Deno.test('collectCalendarItems: eşleşen derslerin gelecek teslimleri ve etkinlikleri', () => {
  const events = parseIcs(ICS, 'Europe/Istanbul');
  const items = collectCalendarItems({
    siteUrl: SITE,
    courseByLms: new Map([
      [calendarCourseId('PHYS 102.A'), 'course-phys'],
      [calendarCourseId('CHEM 105, Sec 2'), 'course-chem'],
    ]),
    events,
    now: NOW,
    today: '2026-11-03',
    timeZone: 'Europe/Istanbul',
  });
  // Quiz 4 opens (its closing carries the date), the past homework, the unmatched
  // MATH 201 and the student's own appointment are not there.
  assertEquals(
    items.map((item) => [item.externalId, item.kind, item.courseId, item.title, item.dueDay]),
    [
      ['event:501', 'assignment', 'course-phys', 'Homework 3', '2026-11-09'],
      ['event:503', 'event', 'course-phys', 'Quiz 4 closes', '2026-11-12'],
      ['event:507', 'assignment', 'course-chem', 'Lab report', '2026-11-15'],
    ],
  );
  // Moodle's last change, never the export's own clock (DTSTAMP).
  assertEquals(items[0]?.updatedAt, '2026-11-01T09:00:00.000Z');
  assertEquals(items[0]?.url, `${SITE}/calendar/view.php?view=day&time=${Date.UTC(2026, 10, 9, 20, 59) / 1000}`);
  assertEquals(items[0]?.files, []);
});

Deno.test('unmatchedCalendarCourses: eşleşmemiş dersin yaklaşan kaydı sessizce düşmez', () => {
  const events = [
    ...parseIcs(ICS, 'Europe/Istanbul'),
    { id: 601, summary: 'MATH 201 Attendance', description: '', course: 'MATH 201', start: NOW + 86_400, allDay: null, modified: null },
    { id: 602, summary: 'Problem Set 5 is due', description: '', course: 'MATH 201', start: NOW + 7 * 86_400, allDay: null, modified: null },
    { id: 603, summary: 'Essay opens', description: '', course: 'HIST 101', start: NOW + 86_400, allDay: null, modified: null },
  ];
  const input = {
    courseByLms: new Map([[calendarCourseId('PHYS 102.A'), 'course-phys']]),
    events,
    now: NOW,
    today: '2026-11-03',
    timeZone: 'Europe/Istanbul',
  };
  // MATH 201: Midterm 2 and Problem Set 5 (attendance hidden); CHEM 105: the lab report.
  // HIST 101 only opens something, the student's own appointment has no course.
  const unmatched = unmatchedCalendarCourses({ ...input, showAttendance: false });
  assertEquals(unmatched, [
    { shortname: 'MATH 201', count: 2 },
    { shortname: 'CHEM 105, Sec 2', count: 1 },
  ]);
  assertEquals(unmatchedCalendarCourses({ ...input, showAttendance: true })[0], { shortname: 'MATH 201', count: 3 });
  assertEquals(
    unmatchedNote(unmatched),
    'Eşleştirilmemiş derslerde 3 yaklaşan kayıt atlandı: MATH 201 (2), CHEM 105, Sec 2 (1). Ders eşleştirmesinden bağlarsan radar onları da okur.',
  );
  assertEquals(unmatchedNote([1, 2, 3, 4, 5].map((n) => ({ shortname: `C${n}`, count: 1 }))).includes('C1 (1), C2 (1), C3 (1) ve 2 ders daha.'), true);
});

Deno.test('calendarCourses ve mergeCourses: takvimin adlandırdığı dersler, sessiz olan kalır', () => {
  const found = calendarCourses(parseIcs(ICS, 'UTC'));
  assertEquals(found.map((course) => course.shortname), ['PHYS 102.A', 'MATH 201', 'CHEM 105, Sec 2']);
  const quiet = { id: calendarCourseId('HIST 101'), shortname: 'HIST 101', fullname: 'HIST 101' };
  assertEquals(
    mergeCourses([quiet, found[0]!], found).map((course) => course.shortname),
    ['CHEM 105, Sec 2', 'HIST 101', 'MATH 201', 'PHYS 102.A'],
  );
});

Deno.test('readCalendar: takvim, Moodle\'ın reddi, okulun engeli ve takvim olmayan adres', async () => {
  const URL_ = `${SITE}/calendar/export_execute.php?userid=42&authtoken=aaaabbbbccccddddeeeeffff0000111122223333`;
  const answer = (response: Response) => async () => response;
  assertEquals((await readCalendar(answer(new Response(ICS, { headers: { 'content-type': 'text/calendar' } })), URL_, 'UTC')).length, 7);
  const refused = await assertRejects(
    () => readCalendar(answer(new Response('Invalid authentication', { headers: { 'content-type': 'text/html' } })), URL_, 'UTC'),
    MoodleError,
  );
  assertEquals(refused.code, 'calendar_auth');
  const blocked = await assertRejects(
    () => readCalendar(answer(new Response('Engellendi.', { status: 403, headers: { 'content-type': 'text/plain' } })), URL_, 'UTC'),
    MoodleError,
  );
  assertEquals([blocked.code, blocked.message], ['blocked', 'Engellendi.']);
  const page = await assertRejects(() => readCalendar(answer(new Response('<html>Giriş</html>')), URL_, 'UTC'), MoodleError);
  assertEquals(page.code, 'not_calendar');
});

Deno.test('radar tekilleştirmesi (2.9): ders + başlık benzerliği + teslim ±2 gün aynı ödevi ikinci kez açmaz', () => {
  assertEquals(homeworkTitleSimilarity('Homework 3: Gauss Law', 'Gauss Law Homework 3') >= 0.75, true);
  // Distinct assignment numbers never collide.
  assertEquals(homeworkTitleSimilarity('Homework 2', 'Homework 3'), 0);

  const existing = [
    { id: 't-custom-hw3', courseId: 'course-physics', title: 'Homework 3', dueDate: '2026-11-11' },
  ];
  assertEquals(
    findDuplicateHomework({ courseId: 'course-physics', title: 'Homework 3', dueDate: '2026-11-10' }, existing)?.title,
    'Homework 3',
  );
  // > 2 days apart -> not a duplicate
  assertEquals(findDuplicateHomework({ courseId: 'course-physics', title: 'Homework 3', dueDate: '2026-11-15' }, existing), null);
  // Different course -> not a duplicate
  assertEquals(findDuplicateHomework({ courseId: 'course-statics', title: 'Homework 3', dueDate: '2026-11-10' }, existing), null);

  // Full proposalsFrom integration: duplicate assignment produces no plannedWork.
  const dedupContext: ReaderContext = { ...context, homework: existing };
  const prompt = buildReadingPrompt([items[0]!], dedupContext);
  const proposals = proposalsFrom(null, prompt, dedupContext);
  const hwProposal = proposals.get('assign:11')!;
  assertEquals(hwProposal.changes.plannedWork, []);
});

Deno.test('R-12: bir ad özel ağa çözülürse bağlanılmaz; şifre başka siteye yönlenmez', async () => {
  const seen: string[] = [];
  const inner = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    seen.push(`${init?.method ?? 'GET'} ${url.toString()}`);
    if (url.pathname === '/login/token.php') {
      return new Response(null, { status: 307, headers: { location: 'https://baska.example/topla' } });
    }
    return new Response('ok');
  };
  const resolver = async (host: string, type: 'A' | 'AAAA'): Promise<string[]> =>
    host === 'ic.okul.edu.tr' && type === 'A' ? ['10.1.2.3'] : type === 'A' ? ['93.184.216.34'] : [];
  const safe = makeSafeFetch(inner, { resolver });
  await assertRejects(() => safe('https://ic.okul.edu.tr/x'), HttpError);
  const answer = await safe('https://lms.okul.edu.tr/login/token.php', { method: 'POST', body: 'password=gizli' });
  assertEquals(answer.status, 307);
  assertEquals(seen, ['POST https://lms.okul.edu.tr/login/token.php']);
});
