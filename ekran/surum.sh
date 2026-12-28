#!/bin/bash
# surum.sh eski|yeni <kod>: o sürümü yerelde kurar (ikincisi birincinin veritabanının üstüne) ve ekranlara bakar.
set -euo pipefail
AD=$1; KOD=$2; EKRAN="$GITHUB_WORKSPACE/ekran"; PROJE="$RUNNER_TEMP/proje"
export OUT="$EKRAN/cikti"

if [[ $AD == eski ]]; then
  git worktree add -q --detach "$PROJE" "$KOD"
  cd "$PROJE"
  supabase start > /dev/null
  eval "$(supabase status -o env)"
  sifre="$(openssl rand -hex 12)"; echo "::add-mask::$sifre"
  echo "ORNEK_SIFRE=$sifre" >> "$GITHUB_ENV"; export ORNEK_SIFRE=$sifre
  sed "s/BURAYA-SIFRE/$sifre/" "$EKRAN/ornek-veri.sql" > "$RUNNER_TEMP/veri.sql"
  psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$RUNNER_TEMP/veri.sql"
else
  cd "$PROJE"
  supabase stop > /dev/null
  git checkout -q --detach "$KOD"
  printf '%s\n' TEKRAR_WEB_URL=http://127.0.0.1:3000 \
    LLM_PROVIDER=openai LLM_BASE_URL=http://172.17.0.1:56699/v1 OPENAI_API_KEY=yerel-deneme 'LLM_PROJECT_KEY_USERS=*' > supabase/functions/.env
  (VARSAYILAN="$EKRAN/degerlendirme.json" node "$EKRAN/sahte-model.mjs" > "$RUNNER_TEMP/model.log" 2>&1 &)
  supabase start > /dev/null
  supabase migration up --local
  eval "$(supabase status -o env)"
fi
echo "$AD: $(git log -1 --format='%h %s')" | tee -a "$OUT/ozet.txt"
export API_URL ANON_KEY SERVICE_ROLE_KEY DB_URL AD
export POSTA_URL="${MAILPIT_URL:-${INBUCKET_URL:-http://127.0.0.1:54324}}"

# Yeni sürümde bağlantı, site daha eskiyken denenir: yayın sırası böyle.
cd "$EKRAN"
if [[ $AD == yeni ]]; then node baglanti.mjs yeni; AD=arada node cek.mjs; fi

cd "$PROJE/web"
printf 'VITE_SUPABASE_URL=%s\nVITE_SUPABASE_ANON_KEY=%s\n' "$API_URL" "$ANON_KEY" > .env.local
npm ci --no-audit --no-fund > /dev/null
npx vite build > "$RUNNER_TEMP/derleme-$AD.log"
pkill -f 'vite preview' || true
(npx vite preview --host 127.0.0.1 --port 3000 --strictPort > "$RUNNER_TEMP/site-$AD.log" 2>&1 &)
curl -sf --retry 20 --retry-connrefused --retry-delay 1 http://127.0.0.1:3000 > /dev/null

cd "$EKRAN"
if [[ $AD == eski ]]; then node baglanti.mjs eski; fi
node cek.mjs
if [[ $AD == yeni ]]; then node baglanti.mjs izin; cp "$RUNNER_TEMP/model.log" "$OUT/model.txt"; fi
