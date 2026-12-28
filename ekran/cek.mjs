// Örnek hesapla giriş yapar ve ekranların görüntüsünü alır.
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:4173';
const OUT = process.env.OUT ?? 'cikti';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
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
    await shot('1-bugun');
    await page.goto(`${BASE}/courses`);
    await page.getByText('Fizik I').first().waitFor({ timeout: 30_000 });
    await shot('2-dersler');
    await page.getByText('Fizik I').first().click();
    await page.getByText('Zayıf konular').first().waitFor({ timeout: 30_000 });
    await shot('3-ders');
    await page.goto(`${BASE}/notebook`);
    const tab = page.getByRole('button', { name: /Takıldığım yerler/ }).or(page.getByRole('radio', { name: /Takıldığım yerler/ })).or(page.getByRole('tab', { name: /Takıldığım yerler/ })).first();
    await tab.waitFor({ timeout: 30_000 });
    await tab.click({ force: true });
    await page.getByText('Doğrusu').first().waitFor({ timeout: 30_000 });
    await shot('4-defter');
    await page.goto(`${BASE}/week`);
    await shot('5-hafta');
  } catch (error) {
    notes.push(`${name} HATA: ${error}`);
    await page.screenshot({ path: `${OUT}/${name}-hata.png` });
    process.exitCode = 1;
  }
  await context.close();
}

await run('genis', { width: 1200, height: 900 }, 2, false);
await run('telefon', { width: 412, height: 860 }, 3, true);
await browser.close();
writeFileSync(`${OUT}/notlar.txt`, notes.join('\n\n'));
