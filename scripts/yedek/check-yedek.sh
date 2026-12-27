#!/usr/bin/env bash
# CI check of the backup: with the demo students in the local Supabase, take a
# backup, wipe the database, restore it, and sign in as one of them again.
# Run after supabase/scripts/check-okul-demo.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
eval "$(supabase status -o env)"
: "${API_URL:?}" "${ANON_KEY:?}" "${SERVICE_ROLE_KEY:?}"
export SUPABASE_CLI=supabase

student=de300000-0000-4000-8000-000000000001
folder="$(mktemp -d)"
printf '%%PDF-1.4\n%% yedek denemesi\n' > "$folder/ders notu.pdf"
curl -sS -f -o /dev/null -X POST "$API_URL/storage/v1/object/attachments/$student/yedek-denemesi/ders%20notu.pdf" \
  -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H 'Content-Type: application/pdf' \
  --data-binary "@$folder/ders notu.pdf"

node scripts/yedek/al.mjs --yerel --klasor "$folder/yedek"
backup="$(ls -d "$folder"/yedek/veri/*)"
cmp "$folder/ders notu.pdf" "$folder/yedek/dosyalar/attachments/$student/yedek-denemesi/ders notu.pdf"
# Nothing of a backup is readable by others.
[ "$(stat -c %a "$folder/yedek")" = 700 ]
[ "$(stat -c %a "$backup/veri.sql.gz")" = 600 ]

# A database with accounts in it is refused.
if node scripts/yedek/geri-yukle.mjs "$backup" 2> "$folder/err.txt"; then
  echo "geri-yukle.mjs dolu bir veritabanının üzerine yazdı" >&2
  exit 1
fi
grep -q "uzerine-yaz" "$folder/err.txt"

echo "yedek alındı, dolu veritabanı korundu; veritabanı siliniyor"
timeout 300 supabase db reset > "$folder/reset.log" 2>&1 || { tail -20 "$folder/reset.log" >&2; exit 1; }
echo "veritabanı boş, yedek geri yükleniyor"
timeout 120 node scripts/yedek/geri-yukle.mjs "$backup"

token="$(curl -sS -f "$API_URL/auth/v1/token?grant_type=password" -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' \
  --data '{"email":"deniz.makine@tekrar.test","password":"ci-demo-sifresi-123"}' | jq -r .access_token)"
courses="$(curl -sS -f "$API_URL/rest/v1/courses?select=id" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $token" | jq length)"
[ "$courses" = 4 ]
curl -sS -f -o "$folder/geri.pdf" "$API_URL/storage/v1/object/authenticated/attachments/$student/yedek-denemesi/ders%20notu.pdf" \
  -H "apikey: $ANON_KEY" -H "Authorization: Bearer $token"
cmp "$folder/ders notu.pdf" "$folder/geri.pdf"
echo "yedek: alındı, geri yüklendi, öğrenci kendi 4 dersini ve dosyasını görüyor"
