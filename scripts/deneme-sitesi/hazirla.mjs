#!/usr/bin/env node
// Deneme sitesinin Supabase projesini hazırlar: "Deneme sitesi" düğmesi
// (.github/workflows/deneme-sitesi.yml) çalıştırır. docs/deneme-sitesi.md
//
//   node scripts/deneme-sitesi/hazirla.mjs --kontrol    yalnız bakar: bu gerçek öğrencilerin projesi mi?
//   node scripts/deneme-sitesi/hazirla.mjs              giriş ayarları + deneme hesapları (yoksa)
//   node scripts/deneme-sitesi/hazirla.mjs --sifirla    deneme hesaplarını silip baştan açar
//
// Ortamdan: SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, DENEME_SIFRESI, SITE_URL
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const API = 'https://api.supabase.com/v1/projects';

/** The password goes into the script as an SQL string. */
export function withPassword(sql, password) {
  if (typeof password !== 'string' || password.length < 8) throw new Error('DENEME_SIFRESI en az 8 karakter olmalı.');
  const filled = sql.replace(`'BURAYA-DEMO-SIFRESI'`, () => `'${password.replace(/'/g, "''")}'`);
  if (filled === sql) throw new Error('Betikte şifre satırı bulunamadı.');
  return filled;
}

/** Why this project must not be touched; null when it is a test project. */
export function refusal(realAccounts) {
  return realAccounts > 3
    ? `Bu projede deneme dışında ${realAccounts} hesap var: gerçek proje olabilir. Hiçbir şey değiştirmeden duruyorum. ` +
        'SUPABASE_PROJECT_REF sırrına deneme projesinin kimliğini yaz.'
    : null;
}

async function main() {
  const { SUPABASE_ACCESS_TOKEN: token, SUPABASE_PROJECT_REF: ref, DENEME_SIFRESI: password, SITE_URL: site } = process.env;
  if (!token || !/^[a-z0-9]{16,30}$/.test(ref ?? '')) throw new Error('SUPABASE_ACCESS_TOKEN ya da SUPABASE_PROJECT_REF eksik.');

  const call = async (path, method, body) => {
    const response = await fetch(`${API}/${ref}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Supabase ${method} ${path} kabul etmedi (${response.status}): ${text.slice(0, 400)}`);
    return text ? JSON.parse(text) : null;
  };
  const sql = (query) => call('/database/query', 'POST', { query });
  const count = async (where) => Number((await sql(`select count(*)::int as n from auth.users where ${where}`))[0].n);

  const stop = refusal(await count(`email is null or email not like '%@tekrar.test'`));
  if (stop) throw new Error(stop);
  console.log('✓ Bu bir deneme projesi: gerçek öğrenci hesabı yok.');
  if (process.argv.includes('--kontrol')) return;

  if (!site) throw new Error('SITE_URL eksik.');
  // Nobody signs up here: the accounts are the made-up ones below.
  await call('/config/auth', 'PATCH', { site_url: site, uri_allow_list: `${site.replace(/\/$/, '')}/**`, disable_signup: true });
  console.log(`✓ Giriş ayarları: site ${site}, yeni kayıt kapalı.`);

  const present = await count(`email like '%@tekrar.test'`);
  if (present >= 8 && !process.argv.includes('--sifirla')) {
    console.log('✓ Deneme hesapları duruyor, dokunulmadı.');
    return;
  }
  for (const file of ['okul-demo.sql', 'deneme-hesaplari.sql']) {
    const path = new URL(`../../supabase/scripts/${file}`, import.meta.url);
    await sql(withPassword(await readFile(path, 'utf8'), password));
  }
  console.log('✓ Hesaplar hazır: arkadas1…arkadas5@tekrar.test (boş) ve üç dolu örnek öğrenci.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  });
}
