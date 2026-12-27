#!/usr/bin/env node
// Beş arkadaşın denemesi nasıl geçti: her hesap ne kadar sürede plana ulaştı,
// neyi yaptı, neyi yapmadı. Yalnız okur. docs/arkadas-denemesi.md
//
// "Deneme sitesi" düğmesi › Deneme hesapları › "yalnız sonuçları göster"
// Ortamdan: SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF
import { pathToFileURL } from 'node:url';

export const RESULT_SQL = `
select split_part(u.email, '@', 1) as hesap,
       (select min(s.created_at) from auth.sessions s where s.user_id = u.id) as giris,
       (select count(*)::int from public.courses c where c.user_id = u.id) as ders,
       (select count(*)::int from public.topics t where t.user_id = u.id and not t.is_general) as konu,
       (select count(*)::int from public.exams e where e.user_id = u.id) as sinav,
       (select min(r.applied_at) from public.weekly_plan_runs r where r.user_id = u.id) as plan,
       (select count(distinct k.due_date)::int from public.tasks k where k.user_id = u.id) as dolu_gun,
       (select count(*)::int from public.task_sessions x where x.user_id = u.id) as sayac,
       (select count(*)::int from public.tasks k where k.user_id = u.id and k.status = 'completed') as biten,
       (select count(*)::int from public.tasks k where k.user_id = u.id and k.source in ('homework', 'manual')) as elle_is
  from auth.users u
 where u.email like 'arkadas%@tekrar.test'
 order by u.email`;

/** The target from the plan: a new account sees a full week within ten minutes. */
export const TARGET_MINUTES = 10;

const minutesBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 6000) / 10;

/** One line per account, in words. */
export function describeRow(row) {
  if (!row.giris) return `${row.hesap}: henüz girilmedi`;
  if (!row.plan) return `${row.hesap}: planı yok (ders ${row.ders}, konu ${row.konu}, sınav ${row.sinav})`;
  const minutes = minutesBetween(row.giris, row.plan);
  return (
    `${row.hesap}: girişten plana ${String(minutes).replace('.', ',')} dakika ${minutes <= TARGET_MINUTES ? '✓' : '✗'}, ` +
    `ders ${row.ders}, konu ${row.konu}, sınav ${row.sinav}, dolu gün ${row.dolu_gun}, ` +
    `sayaç ${row.sayac}, biten iş ${row.biten}, elle eklenen iş ${row.elle_is}`
  );
}

export function summary(rows) {
  const started = rows.filter((row) => row.giris);
  const inTime = started.filter((row) => row.plan && minutesBetween(row.giris, row.plan) <= TARGET_MINUTES);
  return `${started.length} kişi denedi, ${inTime.length} tanesi ${TARGET_MINUTES} dakika içinde dolu bir hafta gördü.`;
}

async function main() {
  const { SUPABASE_ACCESS_TOKEN: token, SUPABASE_PROJECT_REF: ref } = process.env;
  if (!token || !/^[a-z0-9]{16,30}$/.test(ref ?? '')) throw new Error('SUPABASE_ACCESS_TOKEN ya da SUPABASE_PROJECT_REF eksik.');
  const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: RESULT_SQL, read_only: true }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`Supabase sonuçları vermedi (${response.status}).`);
  const rows = await response.json();
  for (const row of rows) console.log(describeRow(row));
  console.log(`\n${summary(rows)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  });
}
