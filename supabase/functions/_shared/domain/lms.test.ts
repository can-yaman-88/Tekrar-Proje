import { assertEquals } from 'jsr:@std/assert@1';
import {
  browserFileUrl,
  CALENDAR_COURSE_BASE,
  calendarCourseId,
  courseMatchScore,
  deadlineDay,
  htmlToText,
  isAttendance,
  loginTypeOf,
  normalizeSiteUrl,
  parseCalendarUrl,
  parseLaunchToken,
  shortDayLabel,
  ssoLaunchUrl,
  suggestCourseMatches,
} from './lms.ts';

const TOKEN = '0123456789abcdef0123456789abcdef';
const SITE_ID = 'fedcba9876543210fedcba9876543210';

Deno.test('normalizeSiteUrl: bir sayfanın adresinden sitenin kendisi', () => {
  assertEquals(normalizeSiteUrl('lms.okul.edu.tr'), 'https://lms.okul.edu.tr');
  assertEquals(normalizeSiteUrl('https://LMS.okul.edu.tr/my/'), 'https://lms.okul.edu.tr');
  assertEquals(normalizeSiteUrl('https://uzem.okul.edu.tr/moodle/login/index.php?x=1'), 'https://uzem.okul.edu.tr/moodle');
  assertEquals(normalizeSiteUrl('https://uzem.okul.edu.tr/moodle/course/view.php?id=4'), 'https://uzem.okul.edu.tr/moodle');
  assertEquals(normalizeSiteUrl(' https://lms.okul.edu.tr/ '), 'https://lms.okul.edu.tr');
  assertEquals(normalizeSiteUrl('http://localhost:8080/moodle'), 'http://localhost:8080/moodle');
});

Deno.test('normalizeSiteUrl: adres olmayanı ve şifresiz http\'yi geri çevirir', () => {
  assertEquals(normalizeSiteUrl(''), null);
  assertEquals(normalizeSiteUrl('okul'), null);
  assertEquals(normalizeSiteUrl('http://lms.okul.edu.tr'), null);
  assertEquals(normalizeSiteUrl('ftp://lms.okul.edu.tr'), null);
  assertEquals(normalizeSiteUrl('https://user:pass@lms.okul.edu.tr'), null);
});

Deno.test('loginTypeOf: Moodle\'ın typeoflogin değerleri', () => {
  assertEquals(loginTypeOf(1), 'app');
  assertEquals(loginTypeOf(2), 'browser');
  assertEquals(loginTypeOf('3'), 'embedded');
  assertEquals(loginTypeOf(undefined), 'app');
});

Deno.test('ssoLaunchUrl: servis, pasaport ve onay sayfası', () => {
  const url = new URL(ssoLaunchUrl({ launchUrl: 'https://lms.okul.edu.tr/admin/tool/mobile/launch.php', passport: 'abc123', oauthId: 2 }));
  assertEquals(url.searchParams.get('service'), 'moodle_mobile_app');
  assertEquals(url.searchParams.get('passport'), 'abc123');
  assertEquals(url.searchParams.get('urlscheme'), 'moodlemobile');
  assertEquals(url.searchParams.get('confirmed'), '1');
  assertEquals(url.searchParams.get('oauthsso'), '2');
});

Deno.test('parseLaunchToken: moodlemobile:// bağlantısı, base64 parçası ve çıplak anahtar', () => {
  const encoded = btoa(`${SITE_ID}:::${TOKEN}:::PrivateToken123`);
  const expected = { token: TOKEN, privateToken: 'PrivateToken123', siteId: SITE_ID };
  assertEquals(parseLaunchToken(`moodlemobile://token=${encoded}`), expected);
  assertEquals(parseLaunchToken(encoded), expected);
  assertEquals(parseLaunchToken(`moodlemobile://token=${encodeURIComponent(encoded)}`), expected);
  // Chrome's console line when no app answers the link.
  assertEquals(
    parseLaunchToken(`Failed to launch 'moodlemobile://token=${encoded}' because the scheme does not have a registered handler.`),
    expected,
  );
  assertEquals(parseLaunchToken(TOKEN.toUpperCase()), { token: TOKEN, privateToken: null, siteId: null });
  // No private token (http site, admin, an old token).
  assertEquals(parseLaunchToken(`moodlemobile://token=${btoa(`${SITE_ID}:::${TOKEN}`)}`), { token: TOKEN, privateToken: null, siteId: SITE_ID });
});

Deno.test('parseLaunchToken: anahtar taşımayan metin', () => {
  assertEquals(parseLaunchToken('merhaba dünya'), null);
  assertEquals(parseLaunchToken(`moodlemobile://token=${btoa('a:::b')}`), null);
  assertEquals(parseLaunchToken('moodlemobile://token=%%%'), null);
});

Deno.test('htmlToText: paragraflar kalır, etiketler gider, varlıklar çözülür', () => {
  const html =
    '<p>Arkadaşlar,</p><p>2. Vize <strong>18 Kasım</strong>&#39;a ertelendi&nbsp;&amp; ilk 6 haftayı kapsıyor.</p>' +
    '<ul><li>Bölüm 1</li><li>Bölüm 2</li></ul><script>alert(1)</script>&ccedil;&#x15f;';
  assertEquals(htmlToText(html), "Arkadaşlar,\n2. Vize 18 Kasım'a ertelendi & ilk 6 haftayı kapsıyor.\n\n• Bölüm 1\n• Bölüm 2\nçş");
  assertEquals(htmlToText(null), '');
  assertEquals(htmlToText('<p>abcdefghij</p>', 5), 'abcd…');
});

Deno.test('ders eşleştirme: ortak kod neredeyse kesin, adlar da tutabilir', () => {
  const physics = { id: 'c1', name: 'Fizik II', code: 'PHYS 102' };
  assertEquals(courseMatchScore(physics, { id: 7, shortname: 'PHYS102.01', fullname: 'Physics II (2026 Güz)' }), 1);
  const statics = { id: 'c2', name: 'Statik', code: null };
  assertEquals(courseMatchScore(statics, { id: 8, shortname: 'CE201', fullname: 'STATİK' }) > 0.6, true);
  const calc = { id: 'c3', name: 'Matematik 2', code: null };
  assertEquals(courseMatchScore(calc, { id: 9, shortname: 'MAT102', fullname: 'Matematik II' }) > 0.6, true);
  // "2" alone is not enough.
  assertEquals(courseMatchScore({ id: 'c4', name: 'Kimya 2', code: null }, { id: 9, shortname: 'MAT102', fullname: 'Matematik II' }), 0);

  const matches = suggestCourseMatches(
    [physics, statics, calc],
    [
      { id: 7, shortname: 'PHYS102.01', fullname: 'Physics II' },
      { id: 8, shortname: 'CE201', fullname: 'Statik' },
      { id: 9, shortname: 'MAT102', fullname: 'Matematik II' },
    ],
    new Set([9]),
  );
  assertEquals([...matches.entries()], [
    ['c1', 7],
    ['c2', 8],
  ]);
});

Deno.test('deadlineDay: gece yarısı teslim bir önceki günün gecesidir', () => {
  // 2026-11-10 00:00 in Istanbul (UTC+3) = 2026-11-09 21:00 UTC.
  assertEquals(deadlineDay(Date.UTC(2026, 10, 9, 21, 0) / 1000, 'Europe/Istanbul'), '2026-11-09');
  // 23:59 stays on its day.
  assertEquals(deadlineDay(Date.UTC(2026, 10, 10, 20, 59) / 1000, 'Europe/Istanbul'), '2026-11-10');
  assertEquals(deadlineDay(Date.UTC(2026, 10, 10, 9, 0) / 1000, 'UTC'), '2026-11-10');
});

Deno.test('shortDayLabel ve browserFileUrl', () => {
  assertEquals(shortDayLabel('2026-11-10'), '10 Kas Salı');
  assertEquals(
    browserFileUrl('https://lms.okul.edu.tr/webservice/pluginfile.php/12/mod_assign/intro/hw3.pdf?forcedownload=1&token=abc'),
    'https://lms.okul.edu.tr/pluginfile.php/12/mod_assign/intro/hw3.pdf?forcedownload=1',
  );
});

const AUTH = 'aaaabbbbccccddddeeeeffff0000111122223333';

Deno.test('parseCalendarUrl: Moodle\'ın takvim bağlantısı, her etkinlik ve yakın geçmiş + gelecek', () => {
  const link = parseCalendarUrl(
    `Takvim URL'si: https://LMS.okul.edu.tr/calendar/export_execute.php?userid=4242&authtoken=${AUTH}&preset_what=user&preset_time=weeknow `,
  );
  assertEquals(link, {
    siteUrl: 'https://lms.okul.edu.tr',
    url: `https://lms.okul.edu.tr/calendar/export_execute.php?userid=4242&authtoken=${AUTH}&preset_what=all&preset_time=recentupcoming`,
    lmsUserId: 4242,
    hint: '3333',
  });
  // A site in a folder, an older link that names the user, &amp; from a page's source.
  assertEquals(
    parseCalendarUrl(`https://uzem.okul.edu.tr/moodle/calendar/export_execute.php?username=ali.veli&amp;authtoken=${AUTH}`)?.url,
    `https://uzem.okul.edu.tr/moodle/calendar/export_execute.php?username=ali.veli&authtoken=${AUTH}&preset_what=all&preset_time=recentupcoming`,
  );
});

Deno.test('parseCalendarUrl: takvim bağlantısı olmayanı geri çevirir', () => {
  assertEquals(parseCalendarUrl('https://lms.okul.edu.tr/calendar/view.php?view=month'), null);
  assertEquals(parseCalendarUrl('https://lms.okul.edu.tr/calendar/export_execute.php?userid=42'), null);
  assertEquals(parseCalendarUrl(`https://lms.okul.edu.tr/calendar/export_execute.php?authtoken=${AUTH}`), null);
  assertEquals(parseCalendarUrl(`http://lms.okul.edu.tr/calendar/export_execute.php?userid=42&authtoken=${AUTH}`), null);
  assertEquals(parseCalendarUrl('moodlemobile://token=abc'), null);
});

Deno.test('calendarCourseId: kısa addan sabit, Moodle kimliklerinin çok üstünde bir numara', () => {
  const id = calendarCourseId('PHYS 102.A');
  assertEquals(id, calendarCourseId('  phys   102.a '));
  assertEquals(id >= CALENDAR_COURSE_BASE && Number.isSafeInteger(id), true);
  assertEquals(id === calendarCourseId('PHYS 102.B'), false);
});

Deno.test('isAttendance: derslerin yoklama oturumları, yalnızca takvimde', () => {
  const event = (title: string) => ({ kind: 'event' as const, title });
  for (const title of ['Attendance', 'PHYS 102 Attendance', 'Lab attendance (Section B)', 'Yoklama', 'Fizik yoklaması', 'YOKLAMA', 'Devam Takibi', 'DEVAM TAKİBİ', 'Devamsızlık', 'DEVAMSIZLIK']) {
    assertEquals(isAttendance(event(title)), true, title);
  }
  for (const title of ['Midterm Exam', 'Quiz 3 closes', 'Final sınavı', 'Proje devam ediyor', 'Lab 4', 'Sunum']) {
    assertEquals(isAttendance(event(title)), false, title);
  }
  // A homework or an announcement about attendance is still news.
  assertEquals(isAttendance({ kind: 'announcement', title: 'Attendance policy update' }), false);
  assertEquals(isAttendance({ kind: 'assignment', title: 'Attendance reflection' }), false);
});
