#!/usr/bin/env bash
# Pushes everything the phone needs to the hosted Supabase project:
# schema, Edge Functions and their secrets.
#
#   scripts/deploy-backend.sh
#   SUPABASE_PROJECT_REF=<ref> scripts/deploy-backend.sh   # another project (CLI 3.x)
#   DRY_RUN=1 scripts/deploy-backend.sh                    # only list what would change
#
# Requires an already linked project (supabase login && supabase link). The
# account holds more than one project, so every command names the target
# instead of letting the CLI ask.
set -euo pipefail
cd "$(dirname "$0")/.."

FUNCTIONS=(daily-checkin ingest-syllabus generate-weekly-plan llm-models focus-timer assistant-chat file-text past-exam card-writer note-automation session-coach note-coach delete-account mas-gmail-radar mas-manage lms-sync mcp-server agent-sync google-calendar-sync)
FUNCTION_ENV="supabase/functions/.env"

LINKED_REF="$(cat supabase/.temp/project-ref 2>/dev/null || true)"
REF="${SUPABASE_PROJECT_REF:-$LINKED_REF}"
if [[ -z "$REF" ]]; then
  echo "✗ Bağlı proje yok: npx supabase link --project-ref <ref>" >&2
  exit 1
fi

# package.json pins CLI 2.x, but without node_modules npx fetches the newest:
# since 3.0 the database commands aim at the local stack unless given --remote,
# and the project is named with --remote=<ref> instead of --project-ref.
CLI_VERSION="$(npx supabase --version 2>/dev/null | tail -n 1)"
if [[ "$CLI_VERSION" =~ ^([0-9]+)\. ]] && (( BASH_REMATCH[1] >= 3 )); then
  DB_TARGET=(--remote="$REF")
  TARGET=(--remote="$REF")
else
  if [[ "$REF" != "$LINKED_REF" ]]; then
    echo "✗ CLI $CLI_VERSION şemayı yalnız bağlı projeye gönderir: önce npx supabase link --project-ref $REF" >&2
    exit 1
  fi
  DB_TARGET=(--linked)
  TARGET=(--project-ref "$REF")
fi
echo "Hedef proje: $REF (Supabase CLI $CLI_VERSION)"

if [[ "${DRY_RUN:-}" == 1 ]]; then
  echo "→ Deneme: gönderilecek migration'lar (hiçbir şey değişmez)"
  npx supabase db push "${DB_TARGET[@]}" --dry-run
  echo "→ Deneme: yayına alınacak Edge Function'lar: ${FUNCTIONS[*]}"
  echo "✓ Deneme bitti; projede hiçbir şey değişmedi."
  exit 0
fi

echo "→ Şema (migrations)"
npx supabase db push "${DB_TARGET[@]}"

echo "→ Edge Function sırları"
if [[ -f "$FUNCTION_ENV" ]]; then
  # Local-only keys stay out: the hosted project injects its own. So does
  # EDGE_WALL_CLOCK_MS: it belongs to the hosted plan, set it there by hand.
  # Security R-22: a private temp file (0600, unique name), removed even when a step fails.
  SECRETS_TMP="$(umask 077 && mktemp "${TMPDIR:-/tmp}/tekrar-secrets.XXXXXX")"
  trap 'rm -f "$SECRETS_TMP"' EXIT
  grep -E '^(LLM_PROVIDER|LLM_MODEL|LLM_TIMEOUT_MS|OPENAI_API_KEY|OPENROUTER_API_KEY|GEMINI_API_KEY|LLM_PROJECT_KEY_USERS|BRAVE_SEARCH_API_KEY|TAVILY_API_KEY)=' "$FUNCTION_ENV" \
    > "$SECRETS_TMP"
  npx supabase secrets set "${TARGET[@]}" --env-file "$SECRETS_TMP"
else
  echo "  ⚠ $FUNCTION_ENV yok; sırları elle ayarla: npx supabase secrets set ${TARGET[*]} LLM_PROVIDER=... "
fi

echo "→ Edge Functions"
for fn in "${FUNCTIONS[@]}"; do
  echo "  · $fn"
  npx supabase functions deploy "$fn" "${TARGET[@]}"
done

echo "✓ Backend yayında. Şimdi web'i derleyip yayınla (web/README.md → Yayınlama)."
