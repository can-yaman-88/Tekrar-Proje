// Örnek hesapla giriş yapar ve ekranların görüntüsünü alır.
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:4173';
const OUT = process.env.OUT ?? 'cikti';
mkdirSync(OUT, { recursive: true });
// Tarih kutuları tarayıcının kendi dilini kullanır.
const browser = await chromium.launch({ channel: 'chrome', args: ['--lang=tr-TR'], env: { ...process.env, LANG: 'tr_TR.UTF-8', LANGUAGE: 'tr' } });
const notes = [];

async function run(name, viewport, scale, isMobile) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: scale, isMobile, hasTouch: isMobile, locale: 'tr-TR', timezoneId: 'Europe/Istanbul', colorScheme: 'light', reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('console', (message) => message.type() === 'error' && notes.push(`${name}: ${message.text()}`));
  await page.goto(BASE);
  await page.getByLabel('E-posta').fill('deniz@ornek.test');
  await page.getByLabel('Şifre', { exact: true }).fill(process.env.ORNEK_SIFRE);
  await page.locator('form').getByRole('button', { name: 'Giriş yap', exact: true }).first().click();
  const shot = async (file, full = false) => {
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1200);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `${OUT}/${name}-${file}.png`, fullPage: full });
    notes.push(`${name}-${file}: ${await page.title()} | ${new URL(page.url()).pathname}\n${await page.locator('body').innerText()}`);
  };
  try {
    await page.getByText('Sıradaki iş').first().waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: /Sonraki \d+ tarih/ }).click();
    await page.getByRole('button', { name: /Bitenler/ }).click();
    await shot('1-bugun');
    await page.goto(`${BASE}/courses`);
    await page.getByText('Fizik I').first().waitFor({ timeout: 30_000 });
    await page.getByText('Fizik I').first().click();
    await page.getByText('Zayıf konular').first().waitFor({ timeout: 30_000 });
    await shot('3-ders');
    await page.goto(`${BASE}/notebook`);
    const tab = page.getByRole('button', { name: /Takıldığım yerler/ }).or(page.getByRole('radio', { name: /Takıldığım yerler/ })).or(page.getByRole('tab', { name: /Takıldığım yerler/ })).first();
    await tab.waitFor({ timeout: 30_000 });
    await tab.click({ force: true });
    await page.getByText('Doğrusu').first().waitFor({ timeout: 30_000 });
    // Hataların kendisi görünsün: sayfa süzgecin hizasına kaydırılır.
    await page.getByText('Hataları karta çevir').first().evaluate((element) => element.scrollIntoView({ block: 'end' }));
    await page.getByText('BIL 110', { exact: true }).first().evaluate((element) => {
      let box = element.parentElement;
      while (box && box.scrollHeight <= box.clientHeight + 1) box = box.parentElement;
      const target = box ?? document.scrollingElement;
      target.scrollTop += element.getBoundingClientRect().top - 156;
    });
    await shot('4-defter');
  } catch (error) {
    notes.push(`${name} HATA: ${error}`);
    await page.screenshot({ path: `${OUT}/${name}-hata.png` });
    process.exitCode = 1;
  }
  await context.close();
}

await run('genis', { width: 1200, height: 900 }, 2, false);
await browser.close();
writeFileSync(`${OUT}/notlar.txt`, notes.join('\n\n'));
