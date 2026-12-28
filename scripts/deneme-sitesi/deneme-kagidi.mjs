#!/usr/bin/env node
// Arkadaşın deneme sırasında açık tuttuğu sayfa: hayali öğrencinin dersleri,
// sınavları ve vakti, kopyala düğmeleriyle. Deneme sitesinin yanına konur
// (deneme.html); canlı siteye hiç girmez. docs/arkadas-denemesi.md
//
//   node scripts/deneme-sitesi/deneme-kagidi.mjs web/dist/deneme.html
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hours = (minutes) => (minutes === 0 ? 'çalışmıyor' : `${minutes / 60} saat`);

/** The whole page; dates are counted from the day it is opened. */
export function paperHtml(scenario) {
  const day = (after) => `<b data-gun="${after}">${after} gün sonra</b>`;
  const courses = scenario.dersler
    .map((course) => {
      const topics = course.konular
        ? `<p>Konu listesi:</p><pre>${escape(course.konular.join('\n'))}</pre><button type="button">Listeyi kopyala</button>`
        : '<p>Bu dersin konu listesi yok ve Deniz konu girmek istemiyor.</p>';
      const exam = course.sinav ? `<p>Sınavı: ${escape(course.sinav.tur)}, ${day(course.sinav.gunSonra)}</p>` : '<p>Sınav tarihi daha belli değil.</p>';
      return `<section><h2>${escape(course.ad)}</h2>${topics}${exam}</section>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Rondelet deneme kâğıdı</title>
<style>
:root { color-scheme: light dark; --zemin: #F3F7F5; --kart: #FFFFFF; --cizgi: #D3DDD9; --yazi: #12211E; --ikincil: #50615C; --vurgu: #0B6B61; --ustu: #FFFFFF; }
@media (prefers-color-scheme: dark) { :root { --zemin: #0D1513; --kart: #14201D; --cizgi: #2E413B; --yazi: #E8F1EE; --ikincil: #9DB0AA; --vurgu: #5FD0BF; --ustu: #0D1513; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--zemin); color: var(--yazi); font: 15px/1.5 "IBM Plex Sans", system-ui, sans-serif; }
main { max-width: 40rem; margin: 0 auto; padding: 24px 16px 48px; }
h1 { font-size: 25px; margin: 0 0 8px; } h2 { font-size: 18px; margin: 0 0 8px; }
p { margin: 0 0 8px; } .ikincil { color: var(--ikincil); }
section { background: var(--kart); border: 1px solid var(--cizgi); border-radius: 10px; padding: 16px; margin: 12px 0; }
pre { margin: 0 0 12px; padding: 12px; border: 1px solid var(--cizgi); border-radius: 10px; white-space: pre-wrap; font: inherit; tab-size: 4; }
button { min-height: 44px; padding: 0 16px; border: 0; border-radius: 10px; background: var(--vurgu); color: var(--ustu); font: inherit; font-weight: 600; cursor: pointer; }
ol { margin: 0; padding-left: 20px; } li { margin: 4px 0; }
</style>
</head>
<body>
<main>
<h1>Sen bugün ${escape(scenario.ogrenci)}’sin</h1>
<p>${escape(scenario.ogrenci)} üniversitede okuyor, dönemin ${scenario.hafta}. haftasında. Aşağıdakiler onun dersleri. Hepsi uydurma.</p>
<p class="ikincil">Kendi e-postanı, gerçek ders notunu ya da başka bir bilgini siteye yazma.</p>
<section>
<h2>Senden istenen</h2>
<ol>
<li>Rondelet'e gir ve bu haftanın planını kur.</li>
<li>Bugünkü ilk işi başlat, sonra bitir.</li>
<li>${escape(scenario.teslim.ders)} dersine bir ödev ekle: ${escape(scenario.teslim.ad)}, teslimi ${day(scenario.teslim.gunSonra)}.</li>
<li>Yarınki bir işi başka bir güne al.</li>
<li>En yakın sınavın ne zaman olduğunu bul.</li>
</ol>
</section>
${courses}
<section>
<h2>Vakti</h2>
<p>Hafta içi her gün ${hours(scenario.vakit.haftaIci)}, cumartesi ${hours(scenario.vakit.cumartesi)}, pazar ${hours(scenario.vakit.pazar)}.</p>
</section>
</main>
<script>
for (const mark of document.querySelectorAll('[data-gun]')) {
  const date = new Date();
  date.setDate(date.getDate() + Number(mark.dataset.gun));
  mark.textContent = date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });
}
for (const button of document.querySelectorAll('button')) {
  button.addEventListener('click', async () => {
    const list = button.previousElementSibling;
    try {
      await navigator.clipboard.writeText(list.textContent);
      button.textContent = 'Kopyalandı';
    } catch {
      getSelection().selectAllChildren(list);
      button.textContent = 'Seçildi, şimdi kopyala';
    }
    setTimeout(() => { button.textContent = 'Listeyi kopyala'; }, 2500);
  });
}
</script>
</body>
</html>
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2];
  if (!target) throw new Error('Nereye yazılacak? Örnek: web/dist/deneme.html');
  await writeFile(target, paperHtml(JSON.parse(await readFile(new URL('senaryo.json', import.meta.url), 'utf8'))));
  console.log(`✓ Deneme kâğıdı: ${target}`);
}
