// `npm run renkler`: writes the site's colour variables from the one palette
// file both apps share (supabase/functions/_shared/domain/palette.ts).
import { writeFile } from 'node:fs/promises';
import { paletteCss } from '../src/shared/ui/theme/paletteCss.ts';

const target = new URL('../src/shared/ui/theme/renkler.css', import.meta.url);
await writeFile(target, paletteCss());
console.log('✓ src/shared/ui/theme/renkler.css yazıldı');
