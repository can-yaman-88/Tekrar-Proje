// Örnek hesapla giriş yapar, sayfaları gezer: görüntü, metin, konsol hataları, taşan sayfalar.
import { appendFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const { AD, OUT, ORNEK_SIFRE, API_URL, POSTA_URL, DB_URL } = process.env;
const BASE = 'http://127.0.0.1:3000';
const YENI = AD === 'yeni';
const text = (line) => appendFileSync(`${OUT}/metin-${AD}.txt`, `${line}\n`);
const problems = []; // konsol, ağ, taşma
const sql = (query) => execFileSync('psql', [DB_URL, '-Atc', query], { encoding: 'utf8' }).trim();
const id = (query) => sql(query).split('\n')[0];

const browser = await chromium.launch({ channel: 'chrome', args: ['--lang=tr-TR'], env: { ...process.env, LANG: 'tr_TR.UTF-8', LANGUAGE: 'tr' } });

async function open(name, { width, height, dark = false, phone = false }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 2 : 1.25, isMobile: phone, hasTouch: phone, locale: 'tr-TR', timezoneId: 'Europe/Istanbul', colorScheme: dark ? 'dark' : 'light', reducedMotion: 'reduce' });
  const page = await context.newPage();
  let at = '';
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${name} ${at} konsol ${m.type()}: ${m.text()} ${m.location().url ?? ''}`));
  page.on('pageerror', (e) => problems.push(`${name} ${at} SAYFA HATASI: ${e.message}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${name} ${at} ağ ${r.status()}: ${r.request().method()} ${r.url().split('?')[0]}`));
  const settle = async () => {
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
  };
  const shot = async (file, full = false) => { await page.mouse.move(0, 0); await page.screenshot({ path: `${OUT}/${AD}-${name}-${file}.png`, fullPage: full }); };
  const read = async (label) => {
    const body = await page.locator('body').innerText();
    text(`\n### ${name} | ${label} | ${await page.title()} | ${new URL(page.url()).pathname}\n${body}`);
    const labels = await page.evaluate(() => [...document.querySelectorAll('[aria-label],[title],[placeholder],[alt]')].flatMap((e) => ['aria-label', 'title', 'placeholder', 'alt'].map((a) => e.getAttribute(a)).filter(Boolean)));
    text(`[etiketler] ${[...new Set(labels)].join(' · ')}`);
    const wide = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${name} ${label} TAŞMA: ${wide} px`);
  };
  const visit = async (path, label, { image = false, full = false, wait = null } = {}) => {
    at = label;
    try {
      await page.goto(`${BASE}${path}`);
      if (wait) await page.getByText(wait).first().waitFor({ timeout: 20_000 });
      await settle();
      await read(label);
      if (image) await shot(label, full);
    } catch (error) {
      problems.push(`${name} ${label} AÇILMADI: ${String(error).split('\n')[0]}`);
      await shot(`${label}-hata`).catch(() => {});
    }
  };
  const signIn = async (password = ORNEK_SIFRE) => {
    await page.goto(BASE);
    await page.getByLabel('E-posta').fill('deniz@ornek.test');
    await page.getByLabel('Şifre', { exact: true }).fill(password);
    await page.locator('form').getByRole('button', { name: 'Giriş yap', exact: true }).first().click();
    await page.getByText('Sıradaki iş').first().waitFor({ timeout: 30_000 });
    await settle();
  };
  return { context, page, visit, shot, read, settle, signIn, at: (label) => (at = label) };
}

const topic = id("select id from public.topics where title = 'Newton yasaları'");
const WEEK = [['/week', 'hafta'], ['/progress', 'gidisat', true], ['/settings#kapasite', 'ayarlar-kapasite']];

const dialogs = async (w) => {
  const step = async (label, run) => {
    w.at(label);
    try { await run(); await w.settle(); await w.read(label); await w.shot(label); } catch (error) { problems.push(`${label} AÇILMADI: ${String(error).split('\n')[0]}`); await w.shot(`${label}-hata`).catch(() => {}); }
  };
  const { page } = w;
  await page.goto(BASE); await w.settle();
  await step('hesap-menusu', () => page.getByRole('button', { name: 'Hesap menüsü' }).click());
  await step('ters-giden', () => page.getByRole('menuitem', { name: 'Bir şey mi ters gitti?' }).click());
  await page.goto(`${BASE}/week`); await w.settle();
  await step('claude-ile', () => page.getByRole('button', { name: 'Claude ile', exact: true }).first().click());
};
/** Dosyalı değerlendirme: önce liste, vazgeçince hiçbir şey değişmez, onaylayınca uygulanır. */
const checkIn = async (w) => {
  const { page } = w;
  const state = () => sql("select md5(string_agg(t.id::text || t.status::text || coalesce(t.correct_count::text, '') || coalesce(t.due_date::text, ''), ',' order by t.id)) from public.tasks t");
  const send = async () => {
    await page.locator('#checkin-report').fill('Sürtünme sorularını bitirdim, 10 soruda 8 doğru. Çözümlerim ekte.');
    if (await page.locator('input[type=file]').count()) await page.locator('input[type=file]').first().setInputFiles(`${OUT}/yeni-genis-giris.png`);
    await w.settle();
    await page.locator('form button[type=submit]').click();
    await page.getByText('Planı değiştirmeden önce').first().waitFor({ timeout: 60_000 });
    await w.settle();
  };
  w.at('degerlendirme-onay');
  try {
    await page.goto(`${BASE}/check-in`); await w.settle();
    const before = state();
    await send(); await w.read('degerlendirme-onay'); await w.shot('degerlendirme-onay');
    if (state() !== before) problems.push('degerlendirme ONAYDAN ÖNCE DEĞİŞTİ');
    await page.getByRole('button', { name: 'Vazgeç, yazıya dön' }).click();
    await page.getByText('Bugün nasıl geçti?').first().waitFor({ timeout: 30_000 }); await w.settle();
    if (state() !== before) problems.push('degerlendirme VAZGEÇİNCE DEĞİŞTİ');
    text(`[değerlendirme] vazgeçince görevler aynı: ${state() === before}`);
    await page.goto(`${BASE}/check-in`); await w.settle();
    await send();
    await page.locator('main button').filter({ hasText: /Onayla|Uygula/ }).first().click();
    await page.getByText('Plan güncellendi').first().waitFor({ timeout: 60_000 });
    await w.settle(); await w.read('degerlendirme-sonuc'); await w.shot('degerlendirme-sonuc');
    text(`[değerlendirme] onaylayınca görevler değişti: ${state() !== before}`);
  } catch (error) { problems.push(`degerlendirme: ${String(error).split('\n')[0]}`); await w.shot('degerlendirme-hata').catch(() => {}); await w.read('degerlendirme-hata').catch(() => {}); }
};

if (AD === 'arada') {
  // Yayının ortası: veritabanı ve fonksiyonlar yeni, site eski.
  const g = await open('genis', { width: 1280, height: 900 });
  await g.signIn(); await g.read('bugun'); await g.shot('bugun');
  for (const [path, label] of [['/week', 'hafta'], ['/progress', 'gidisat'], ['/assistant', 'asistan'], ['/dis-asistan', 'dis-asistan'], ['/notes', 'notlar'], ['/files', 'dosyalar'], ['/settings?grup=gorunum', 'ayarlar-gorunum'], ['/settings?grup=gelismis', 'ayarlar-gelismis']]) await g.visit(path, label, { image: label === 'dis-asistan' });
  await g.context.close();
} else if (!YENI) {
  const g = await open('genis', { width: 1280, height: 900 });
  await g.signIn(); await g.read('bugun'); await g.shot('bugun');
  for (const [path, label, full] of WEEK) await g.visit(path, label, { image: true, full });
  await g.context.close();
} else {
  // Oturum açmadan.
  const g = await open('genis', { width: 1280, height: 900 });
  await g.visit('/sign-in', 'giris', { image: true });
  const icon = await g.page.evaluate(async () => { const href = document.querySelector('link[rel=icon]').href; return { href, body: await (await fetch(href)).text() }; });
  text(`[simge] ${icon.href} ${icon.body.slice(0, 400)}`);
  await g.visit('/gizlilik', 'gizlilik', { image: true });
  await g.page.goto(`${BASE}/sign-in`);
  await g.page.getByText('Şifremi unuttum').click(); await g.settle(); await g.read('sifremi-unuttum'); await g.shot('sifremi-unuttum');

  // Şifre sıfırlama: gerçek posta, gerçek bağlantı.
  try {
    g.at('sifre-sifirlama');
    await g.page.getByLabel('E-posta').fill('deniz@ornek.test');
    await g.page.getByRole('button', { name: 'Bağlantı gönder' }).click();
    await g.settle(); await g.read('sifre-postasi-gitti');
    let link = null;
    for (let i = 0; i < 20 && !link; i++) {
      await g.page.waitForTimeout(500);
      const list = await fetch(`${POSTA_URL}/api/v1/messages`).then((r) => r.json()).catch(() => null);
      const mail = list?.messages?.[0];
      if (!mail) continue;
      const full = await fetch(`${POSTA_URL}/api/v1/message/${mail.ID}`).then((r) => r.json());
      text(`[posta] ${full.From?.Name} <${full.From?.Address}> | ${full.Subject}\n${full.Text.replace(/token=[^&\s]+/g, 'token=…')}`);
      link = (full.HTML ?? '').match(/href="([^"]+verify[^"]+)"/)?.[1]?.replaceAll('&amp;', '&') ?? null;
    }
    if (!link) throw new Error('posta gelmedi');
    await g.page.goto(link);
    await g.page.getByText('Yeni şifreni seç').waitFor({ timeout: 20_000 });
    await g.settle(); await g.read('yeni-sifre'); await g.shot('yeni-sifre');
    await g.page.getByLabel('Yeni şifre', { exact: true }).fill(ORNEK_SIFRE + 'a');
    await g.page.getByLabel('Yeni şifre (tekrar)').fill(ORNEK_SIFRE + 'a');
    await g.page.locator('form').getByRole('button').last().click();
    await g.page.getByText('Yeni şifren kaydedildi').waitFor({ timeout: 20_000 });
    await g.read('sifre-kaydedildi'); await g.shot('sifre-kaydedildi');
  } catch (error) { problems.push(`genis sifre-sifirlama AÇILMADI: ${String(error).split('\n')[0]}`); await g.shot('sifre-hata').catch(() => {}); }
  sql(`update auth.users set encrypted_password = extensions.crypt('${ORNEK_SIFRE}', extensions.gen_salt('bf')) where email = 'deniz@ornek.test'`);
  await g.context.clearCookies(); await g.page.evaluate(() => localStorage.clear());

  await g.signIn(); await g.read('bugun'); await g.shot('bugun');
  for (const [path, label, full] of WEEK) await g.visit(path, label, { image: true, full });
  const course = id("select id from public.courses where code = 'FIZ 101'");
  const exam = id(`select id from public.exams where course_id = '${course}' and kind = 'final'`);
  const task = id("select id from public.tasks where title = 'Sürtünme ve eğik düzlem: 10 soru'");
  const note = id("select id from public.notes where title = 'Newton yasaları özeti'");
  const file = id("select id from public.attachments order by created_at desc limit 1");
  const thread = id("select id from public.assistant_threads where outside_client is not null order by last_message_at desc limit 1");
  const document = id("select id from public.assistant_messages where canvas_artifact is not null order by created_at desc limit 1");
  const pages = [
    ['/hos-geldin', 'ilk-kurulum'], ['/weekly-summary', 'haftalik-ozet'], ['/study-time', 'calisma-sureleri', true], ['/radar', 'okul-takvimi', true],
    ['/projects/day', 'gunum'], ['/projects', 'projeler'], ['/mas/weekly', 'mas-hafta'], ['/courses', 'dersler'], [`/courses/${course}`, 'ders'],
    [`/topics/${topic}`, 'konu'], [`/exams/${exam}`, 'sinav'], [`/tasks/${task}`, 'gorev', true], ['/notes', 'notlar'], [`/notes/${note}`, 'not'], ['/files', 'dosyalar', true],
    ...(file ? [[`/files/${file}`, 'dosya', true]] : []), ...(document ? [[`/documents/${document}`, 'belge', true]] : []),
    ['/exam-analysis', 'sinav-analizi'], ['/automation', 'not-otomasyonu'], ['/notebook', 'defter'], ['/cards', 'kartlar'], ['/review-radar', 'zayif-konular'],
    ['/assistant', 'asistan', true], ...(thread ? [[`/assistant/${thread}`, 'asistan-kaydi', true]] : []), ['/dis-asistan', 'dis-asistan', true], ['/check-in', 'degerlendirme'], ['/history', 'gecmis'],
    ['/settings?grup=hesap', 'ayarlar-hesap', true], ['/settings?grup=dersler', 'ayarlar-dersler'], ['/settings?grup=planlama', 'ayarlar-planlama'],
    ['/settings?grup=gorunum', 'ayarlar-gorunum', true], ['/settings?grup=gelismis', 'ayarlar-gelismis', true], ['/olmayan-sayfa', 'olmayan-sayfa'],
  ];
  for (const [path, label, image = false] of pages) await g.visit(path, label, { image, full: label.startsWith('ayarlar') });

  // Kurulum adımları açık hâliyle.
  await g.visit('/settings#dis-yapay-zeka', 'baglanti-karti');
  for (const guide of ['Claude (claude.ai ve masaüstü)', 'ChatGPT', 'Cursor']) {
    await g.page.getByRole('button', { name: guide, exact: true }).click().catch((e) => problems.push(`kurulum adımı ${guide}: ${String(e).split('\n')[0]}`));
    await g.settle(); await g.read(`kurulum-${guide}`);
    if (guide.startsWith('Claude')) await g.shot('kurulum-claude');
  }
  await dialogs(g);
  await g.page.goto(BASE); await g.settle();
  await g.page.getByRole('button', { name: 'Menüyü daralt' }).click(); await g.settle(); await g.shot('dar-menu');
  await g.page.getByRole('button', { name: /^Menüyü/ }).click().catch(() => {});
  await checkIn(g);
  await g.context.close();
  const u = await open('genis', { width: 1280, height: 900 });
  await u.page.goto(`${BASE}/sign-in`); await u.page.getByText('Oluştur').click(); await u.settle(); await u.read('kayit'); await u.shot('kayit');
  // Konsolu gerçekten dinliyor muyuz: bilerek bir hata.
  u.at('KONTROL'); await u.page.evaluate(() => console.error('bilerek yazılan hata')); await u.page.waitForTimeout(200);
  await u.context.close();

  const k = await open('genis-koyu', { width: 1280, height: 900, dark: true });
  await k.visit('/sign-in', 'giris', { image: true });
  await k.signIn(); await k.read('bugun'); await k.shot('bugun');
  for (const [path, label, full] of WEEK.slice(0, 2)) await k.visit(path, label, { image: true, full });
  await k.visit('/settings?grup=gelismis', 'ayarlar-gelismis', { image: true });
  await k.context.close();

  for (const dark of [false, true]) {
    const t = await open(dark ? 'telefon-koyu' : 'telefon', { width: 390, height: 844, phone: true, dark });
    await t.visit('/sign-in', 'giris', { image: true });
    await t.signIn(); await t.read('bugun'); await t.shot('bugun');
    for (const [path, label, full] of [...WEEK.slice(0, 2), ['/settings', 'ayarlar'], ['/settings?grup=hesap', 'ayarlar-hesap', true], ['/settings?grup=gelismis', 'ayarlar-gelismis', true], ['/dis-asistan', 'dis-asistan'], ['/study-time', 'calisma-sureleri'], ['/gizlilik', 'gizlilik']]) await t.visit(path, label, { image: true, full });
    await dialogs(t);
    await t.context.close();
  }

  // Kütüphaneye kaydedilen PDF.
  if (file) {
    const path = id(`select storage_path from public.attachments where id = '${file}'`);
    const pdf = await fetch(`${API_URL}/storage/v1/object/attachments/${path}`, { headers: { apikey: process.env.SERVICE_ROLE_KEY, Authorization: `Bearer ${process.env.SERVICE_ROLE_KEY}` } });
    if (pdf.ok) writeFileSync(`${OUT}/belge.pdf`, Buffer.from(await pdf.arrayBuffer())); else problems.push(`belge indirilemedi ${pdf.status}`);
  }
}
await browser.close();
writeFileSync(`${OUT}/sorunlar-${AD}.txt`, [...new Set(problems)].join('\n') + '\n');
console.log(`${AD}: ${new Set(problems).size} satır sorun`); console.log([...new Set(problems)].join('\n'));
