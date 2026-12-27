#!/usr/bin/env bash
# CI check for supabase/scripts/okul-demo.sql against the local Supabase
# (`supabase start`): runs the demo script twice (it must be re-runnable), then
# signs in as each demo student through Supabase Auth and reads their courses
# through the API, so row level security decides what comes back.
set -euo pipefail

cd "$(dirname "$0")/../.."
eval "$(supabase status -o env)"
: "${DB_URL:?}" "${API_URL:?}" "${ANON_KEY:?}"

password='ci-demo-sifresi-123'
work="$(mktemp -d)"
sed "s/'BURAYA-DEMO-SIFRESI'/'$password'/" supabase/scripts/okul-demo.sql > "$work/demo.sql"
if cmp -s supabase/scripts/okul-demo.sql "$work/demo.sql"; then
  echo "okul-demo.sql: şifre satırı bulunamadı" >&2
  exit 1
fi

# The untouched script must refuse to run.
if psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f supabase/scripts/okul-demo.sql 2> "$work/err.txt"; then
  echo "okul-demo.sql şifre yazılmadan çalıştı" >&2
  exit 1
fi
grep -q "v_password" "$work/err.txt"

psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$work/demo.sql"
psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$work/demo.sql"

# The test site's five empty accounts, beside the demo students (run twice too).
sed "s/'BURAYA-DEMO-SIFRESI'/'$password'/" supabase/scripts/deneme-hesaplari.sql > "$work/hesaplar.sql"
psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$work/hesaplar.sql"
psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$work/hesaplar.sql"
psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$work/demo.sql"

counts="$(psql "$DB_URL" -At -v ON_ERROR_STOP=1 -c "
  select count(distinct u.id) || ' ' || count(distinct c.id) || ' ' || count(distinct t.id)
  from auth.users u
  left join public.courses c on c.user_id = u.id
  left join public.tasks t on t.user_id = u.id
  where u.email like '%@tekrar.test' and u.id::text like 'de300000-%'")"
echo "demo: kullanıcı ders görev = $counts"
read -r users courses tasks <<< "$counts"
[ "$users" = 3 ] && [ "$courses" = 12 ] && [ "$tasks" -gt 60 ]

for email in deniz.makine@tekrar.test ece.endustri@tekrar.test kerem.bilgisayar@tekrar.test; do
  token="$(curl -sS -f "$API_URL/auth/v1/token?grant_type=password" \
    -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' \
    --data "{\"email\":\"$email\",\"password\":\"$password\"}" | jq -r .access_token)"
  [ -n "$token" ] && [ "$token" != null ]

  seen="$(curl -sS -f "$API_URL/rest/v1/courses?select=id" \
    -H "apikey: $ANON_KEY" -H "Authorization: Bearer $token" | jq length)"
  today="$(curl -sS -f "$API_URL/rest/v1/tasks?select=id&status=eq.pending" \
    -H "apikey: $ANON_KEY" -H "Authorization: Bearer $token" | jq length)"
  echo "$email: giriş tamam, $seen ders, $today bekleyen görev görüyor"
  [ "$seen" = 4 ] && [ "$today" -gt 0 ]
done

token="$(curl -sS -f "$API_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' \
  --data "{\"email\":\"arkadas3@tekrar.test\",\"password\":\"$password\"}" | jq -r .access_token)"
seen="$(curl -sS -f "$API_URL/rest/v1/courses?select=id" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $token" | jq length)"
[ "$seen" = 0 ]

# "yalnız sonuçları göster": five friends' accounts, the one that just signed in among them.
results="$(node -e "import('$PWD/scripts/deneme-sitesi/sonuc.mjs').then((m) => process.stdout.write('select count(*) || \' \' || count(giris) from (' + m.RESULT_SQL + ') as sonuc'))" | psql "$DB_URL" -At -v ON_ERROR_STOP=1)"
echo "deneme sonuçları: hesap giriş = $results"
[ "$results" = "5 1" ]

# A wrong password is refused.
status="$(curl -sS -o /dev/null -w '%{http_code}' "$API_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' \
  --data '{"email":"deniz.makine@tekrar.test","password":"yanlis-sifre"}')"
[ "$status" = 400 ]

echo "okul-demo.sql: tamam"
