#!/usr/bin/env bash
# Site klasörü bir git deposu değilse (içinde .git olmasın diye) kodu bu depodan oraya getirir:
# değişen ve yeni dosyaları yazar, depodan silinenleri siler. .env dosyalarına ve depoda hiç
# olmamış dosyalara dokunmaz. Klasörde elle değiştirilmiş bir dosya varsa hiçbir şey yapmadan durur.
#
#   cd ~/tekrar-proje-github && git pull
#   bash scripts/kodu-getir.sh /var/www/tekrar-web            # klasördeki sürümü kendisi bulur
#   bash scripts/kodu-getir.sh /var/www/tekrar-web bb48cc9    # ya da sen söylersin
#
# Getirdiği sürümü klasördeki .tekrar-kaynak dosyasına yazar; canli:kontrol ve site derlemesi
# (surum.json) sürüm kodunu oradan okur. docs/sunucuda-yayin.md › "Sunucun farklı kurulduysa".
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
[[ $# -ge 1 ]] || { echo "Kullanım: bash scripts/kodu-getir.sh <site klasörü> [klasördeki sürüm]"; exit 2; }
target="$(cd "$1" && pwd)"
[[ "$target" != "$repo" ]] || { echo "✗ Bu klasör deponun kendisi: başka bir klasör ver."; exit 1; }
[[ ! -e "$target/.git" ]] || { echo "✗ $target bir git deposu: orada git pull yeter."; exit 1; }

cd "$repo"
git() { command git -c core.quotePath=false "$@"; }
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "✗ $repo içinde gönderilmemiş değişiklik var."; exit 1; }
new="$(git rev-parse HEAD)"

# Which version the folder holds now: as told, as last brought, or as last built.
old="${2:-}"
if [[ -z "$old" && -f "$target/.tekrar-kaynak" ]]; then read -r old _ < "$target/.tekrar-kaynak"; fi
if [[ -z "$old" && -f "$target/web/dist/surum.json" ]]; then
  old="$(sed -nE 's/.*"commit":"([0-9a-f]+)".*/\1/p' "$target/web/dist/surum.json")"
fi
[[ -n "$old" ]] || { echo "✗ Klasördeki kodun sürümü bilinmiyor: yedi harfli kodu ikinci olarak ver."; exit 1; }
git cat-file -e "$old^{commit}" 2>/dev/null || { echo "✗ $old bu depoda yok: önce git pull."; exit 1; }
old="$(git rev-parse "$old^{commit}")"
git merge-base --is-ancestor "$old" "$new" \
  || { echo "✗ Klasördeki ${old:0:7}, buradaki ${new:0:7} sürümünün gerisinde değil."; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# The folder must hold exactly the old version: what `git status --short` checks in a checkout.
# Called in $(…), so the index variable stays in that subshell.
same_as() {
  export GIT_INDEX_FILE="$tmp/index"
  git read-tree "$1"
  git --work-tree="$target" update-index -q --refresh > /dev/null 2>&1 || true
  git --work-tree="$target" diff-files --name-only
}
own="$(same_as "$old")"
if [[ -n "$own" ]]; then
  echo "✗ Klasördeki bu dosyalar ${old:0:7} sürümünden farklı (elle değiştirilmiş ya da silinmiş):"
  sed 's/^/    /' <<< "$own"
  echo "  Hiçbir şey değişmedi. Önce bunları GitHub'a gönder ya da geri al."
  exit 1
fi

if [[ "$old" != "$new" ]]; then
  mkdir "$tmp/yeni"
  git -c tar.umask=022 archive "$new" | tar -x -C "$tmp/yeni"
  added=0 changed=0 removed=0
  while IFS=$'\t' read -r status path; do
    case "$status" in
      A | M | T)
        [[ "$status" == A ]] && added=$((added + 1)) || changed=$((changed + 1))
        mkdir -p "$target/$(dirname "$path")"
        # Onto an existing file cp keeps its owner; --preserve=mode carries a new executable bit.
        cp --preserve=mode "$tmp/yeni/$path" "$target/$path"
        ;;
      D)
        removed=$((removed + 1))
        rm -f "$target/$path"
        (cd "$target" && rmdir -p --ignore-fail-on-non-empty "$(dirname "$path")" 2> /dev/null || true)
        ;;
    esac
  done < <(git diff --name-status --no-renames "$old" "$new")
  left="$(same_as "$new")"
  [[ -z "$left" ]] || { echo "✗ Getirilemeyen dosyalar:"; sed 's/^/    /' <<< "$left"; exit 1; }
  echo "✓ Kod getirildi: ${old:0:7} → ${new:0:7} ($changed değişen, $added yeni, $removed silinen dosya)"
else
  echo "✓ Klasör zaten ${new:0:7} sürümünde"
fi
git log -1 --format='%h %cd' --date=format:'%d.%m.%Y %H:%M' "$new" > "$target/.tekrar-kaynak"
