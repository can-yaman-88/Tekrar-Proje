#!/usr/bin/env bash
# Sunucuda çalışır, yalnız bakar: hangi sürüm yayında, veritabanı güncel mi,
# güvenlik ayarları yerinde mi. Hiçbir şeyi değiştirmez, gizli değer yazmaz.
#
#   npm run canli:kontrol
#   SITE=https://baska.adres npm run canli:kontrol
set -uo pipefail
cd "$(dirname "$0")/.."
SITE="${SITE:-https://tekrar.worldofthecan.uk}"
# The repo's own CLI, else the pinned one (scripts/yedek/ortak.mjs). Plain `npx supabase` would ask
# before downloading, and the question is hidden here: the script would wait for ever.
supa() { if [[ -x node_modules/.bin/supabase ]]; then node_modules/.bin/supabase "$@"; else npx --yes supabase@2.117.0 "$@"; fi; }
problems=0
ok() { echo "✓ $1"; }
bad() { echo "✗ $1"; [[ -n "${2:-}" ]] && echo "    → $2"; problems=$((problems + 1)); }

# A folder that is no git checkout names its code in .tekrar-kaynak (scripts/kodu-getir.sh writes it).
if code="$(git log -1 --format='%h, %cd' --date=format:'%d.%m.%Y %H:%M' 2>/dev/null)"; then :
elif [[ -f .tekrar-kaynak ]]; then read -r hash when < .tekrar-kaynak; code="$hash, $when"
else code="bilinmiyor (git deposu değil; kodu scripts/kodu-getir.sh ile getir)"; fi
echo "Klasördeki kod: $code"
live="$(curl -fsS --max-time 20 "$SITE/surum.json" 2>/dev/null || true)"
if [[ "$live" == *'"commit"'* ]]; then
  ok "Yayındaki site: $(sed -E 's/.*"commit":"([^"]*)".*"builtAt":"([^"]*)".*/\1, \2/' <<< "$live")"
else
  echo "• Yayındaki site sürümünü söylemiyor: 27 Aralık 2026'dan eski bir derleme. Bir sonraki yayından sonra yazar."
fi

newest="$(ls supabase/migrations | grep -oE '^[0-9]+' | sort | tail -n 1)"
# `-o pretty`: the CLI answers an AI agent (AI_AGENT, CLAUDECODE…) in JSON when it is not told, and the
# check below reads the table.
if list="$(supa migration list --linked -o pretty 2>/dev/null)"; then
  if grep -qE "^[^0-9]*${newest}[^0-9]+${newest}" <<< "$list"; then ok "Veritabanı bu kodla aynı ($newest)"
  else bad "Veritabanı bu koddan geride (son değişiklik $newest yok)" "npm run deploy:backend"; fi
else
  bad "Supabase'e bağlanılamadı" "npx supabase login, sonra yeniden dene"
fi

if secrets="$(supa secrets list 2>/dev/null)"; then
  if grep -q 'LLM_PROJECT_KEY_USERS' <<< "$secrets"; then ok "Sunucunun yapay zekâ anahtarı seçtiğin hesaplarla sınırlı (LLM_PROJECT_KEY_USERS tanımlı)"
  elif grep -qE '(OPENROUTER|OPENAI|GEMINI)_API_KEY' <<< "$secrets"; then
    bad "LLM_PROJECT_KEY_USERS tanımlı değil: sunucudaki anahtarı sen de kullanamazsın" "npx supabase secrets set LLM_PROJECT_KEY_USERS=<hesap kimliğin> (Supabase › Authentication › Users)"
  else ok "Sunucuda ortak yapay zekâ anahtarı yok; herkes kendi anahtarını kullanır"; fi
fi

if command -v bwrap > /dev/null; then ok "Not otomasyonunun güvenlik paketi kurulu (bubblewrap)"
else bad "Not otomasyonunun güvenlik paketi yok (bubblewrap)" "sudo apt install bubblewrap"; fi

if headers="$(curl -fsSI --max-time 20 "$SITE" 2>/dev/null)"; then
  if grep -qi '^x-content-type-options' <<< "$headers" && grep -qi '^content-security-policy' <<< "$headers"; then ok "Sitenin güvenlik başlıkları açık"
  else bad "Sitenin güvenlik başlıkları eksik" "docs/guvenlik/nginx-guvenlik.conf içindeki satırlar"; fi
else
  bad "Site açılmadı: $SITE"
fi

if [[ -d "$HOME/tekrar-yedek/veri" ]] && [[ -n "$(find "$HOME/tekrar-yedek/veri" -name yedek.json -mtime -2 2>/dev/null)" ]]; then ok "Son iki günde yedek alınmış"
else bad "Son iki günde yedek yok" "npm run yedek:kur"; fi

echo
if (( problems == 0 )); then echo "Her şey yerinde."; else echo "$problems konu seni bekliyor."; fi
exit 0
