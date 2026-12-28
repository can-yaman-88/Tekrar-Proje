import { assert, assertEquals } from 'jsr:@std/assert@1';
import { AI_CONNECTION_NAME, APP, APP_NAME } from './app-name.ts';

const REPO = new URL('../../../../', import.meta.url).pathname;

function* sources(folder: string): Generator<string> {
  for (const entry of Deno.readDirSync(folder)) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory) {
      if (entry.name !== 'node_modules' && entry.name !== 'integration') yield* sources(path);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.|database\.types/.test(entry.name)) yield path;
  }
}

/** The file without its comments (whole-line and block ones), where the app's first name may stand. */
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

Deno.test('ad Türkçe ekleriyle birlikte tek yerden gelir', () => {
  assertEquals([APP.of, APP.it, APP.to, APP.at, APP.from, APP.within], [
    "Rondelet'in",
    "Rondelet'i",
    "Rondelet'e",
    "Rondelet'te",
    "Rondelet'ten",
    "Rondelet'teki",
  ]);
});

// "Tekrar" stays as the word for a review. With an apostrophe it can only be the app's
// old name, and so can "Tekrar hesabın", "Tekrar uygulaması", "Tekrar sekmesi"…
Deno.test('ekranda, mesajda ve yapay zekâya söylenende uygulamanın eski adı kalmadı', () => {
  const oldName = /Tekrar(?:(?:\\?'|’|&apos;)(?:s|a|ı|ın|da|dan|daki)(?![a-zçğıöşü])| (?:hesab|uygulama|sekme|asistan|kronometre|sayfasında|tuval|ana sayfa|açık kaynak))/;
  const left: string[] = [];
  for (const folder of ['web/src', 'supabase/functions']) {
    for (const path of sources(`${REPO}${folder}`)) {
      for (const line of code(Deno.readTextFileSync(path)).split('\n')) {
        if (oldName.test(line)) left.push(`${path.slice(REPO.length)}: ${line.trim().slice(0, 120)}`);
      }
    }
  }
  assertEquals(left, []);
});

Deno.test('sekmedeki ad ve simge uygulamanınkiyle aynı', () => {
  const page = Deno.readTextFileSync(`${REPO}web/index.html`);
  assert(page.includes(`<title>${APP_NAME}</title>`) && page.includes(`<noscript>${APP.it} `), 'web/index.html');
  const logo = Deno.readTextFileSync(`${REPO}web/src/shared/ui/components/Logo.tsx`);
  const shapes = [...Deno.readTextFileSync(`${REPO}web/public/favicon.svg`).matchAll(/ d="([^"]+)"/g)].map((match) => match[1]!);
  assertEquals(shapes.length, 2);
  for (const shape of shapes) assert(logo.includes(shape), `Logo.tsx: ${shape}`);
});

Deno.test('dış yapay zekânın bağlantısı ilk adını korur: kurulmuş bağlantılar ona göre çalışıyor', () => {
  assertEquals(AI_CONNECTION_NAME, 'Tekrar');
  assertEquals(APP_NAME === (AI_CONNECTION_NAME as string), false);
});
