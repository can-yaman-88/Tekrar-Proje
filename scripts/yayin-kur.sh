#!/usr/bin/env bash
# GitHub'daki "Yayına al" düğmesine sunucuda yer açar (docs/yayin.md). Sunucuda, bir kez:
#
#   sudo bash scripts/yayin-kur.sh /sitenin/klasoru   # kur, ya da anahtarı yenile
#   sudo bash scripts/yayin-kur.sh --kaldir           # hepsini geri al
#
# Yaptığı: yalnız bu iş için bir kullanıcı (tekrar-yayin) açar, site klasörünü ona verir ve
# yalnız o klasöre dosya yazabilen bir SSH anahtarı üretir. Anahtarın gizli kısmını bir kez
# ekrana yazar, sunucuda saklamaz. Yeniden çalıştırınca eski anahtar geçmez olur.
set -euo pipefail
KIM=tekrar-yayin
YETKI="/home/$KIM/.ssh/authorized_keys"

dur() { echo "✗ $1" >&2; shift; for satir in "$@"; do echo "  $satir" >&2; done; exit 1; }
[[ "$(id -u)" == 0 ]] || dur "Başına sudo yaz: sudo bash scripts/yayin-kur.sh ..."

if [[ "${1:-}" == --kaldir ]]; then
  id "$KIM" > /dev/null 2>&1 || { echo "✓ Zaten kurulu değil."; exit 0; }
  klasor="$(sed -nE 's/^command="[^ ]+ -wo ([^"]+)".*/\1/p' "$YETKI" 2> /dev/null | head -n 1 || true)"
  [[ -n "$klasor" && -d "$klasor" ]] && chown -R root: "$klasor"
  rm -f "$YETKI"
  # The key is dead from here on. systemd keeps a process of the user for a while after its last
  # connection, and userdel refuses while one runs: end this user's own ones first.
  loginctl terminate-user "$KIM" 2> /dev/null || true
  for deneme in 1 2 3 4 5; do
    pkill -KILL -u "$KIM" 2> /dev/null || true
    pgrep -u "$KIM" > /dev/null || break
    sleep 1
  done
  userdel --remove "$KIM" 2> /dev/null || { ! id "$KIM" > /dev/null 2>&1; } \
    || dur "Anahtar silindi, GitHub artık bağlanamaz; ama $KIM kullanıcısı silinemedi." "Birazdan yeniden çalıştır: sudo bash scripts/yayin-kur.sh --kaldir"
  echo "✓ Kaldırıldı: GitHub'daki anahtar artık bu sunucuda geçmez. Site klasörü yerinde duruyor."
  exit 0
fi

[[ $# == 1 && "$1" == /* ]] || dur "Sitenin klasörünü yaz: sudo bash scripts/yayin-kur.sh /sitenin/klasoru" \
  "nginx'in sunduğu klasör: grep -rn 'root ' /etc/nginx/sites-enabled/"
klasor="$(realpath -e -- "$1" 2> /dev/null)" || dur "Böyle bir klasör yok: $1"
[[ "$klasor" =~ ^/[A-Za-z0-9._/-]+$ ]] || dur "Klasör adında boşluk ya da özel karakter var: $klasor"

# The key may write anything in this folder. The project itself holds .env files and scripts that run at
# night, so it must never be that folder; and a folder with no built site in it is a typing mistake.
for iz in .git .env package.json supabase .tekrar-kaynak; do
  [[ -e "$klasor/$iz" ]] && dur "Bu klasörde yalnız site değil, projenin kendisi de duruyor ($iz): $klasor" \
    "GitHub'daki anahtar buraya yazamamalı. Siteye ayrı bir klasör ver: docs/yayin.md, \"Site projenin içinden sunuluyorsa\""
done
[[ -f "$klasor/index.html" && -d "$klasor/assets" ]] || dur "Bu klasörde derlenmiş site yok (index.html ve assets/): $klasor"

command -v sshd > /dev/null || dur "Bu makinede SSH sunucusu yok; GitHub buraya dosya gönderemez."
if ! command -v rrsync > /dev/null; then
  command -v rsync > /dev/null || dur "rsync kurulu değil: sudo apt install rsync, sonra yeniden çalıştır"
  if [[ -f /usr/share/doc/rsync/scripts/rrsync ]]; then install -m 755 /usr/share/doc/rsync/scripts/rrsync /usr/local/bin/rrsync
  elif [[ -f /usr/share/doc/rsync/scripts/rrsync.gz ]]; then
    gunzip -c /usr/share/doc/rsync/scripts/rrsync.gz > /usr/local/bin/rrsync && chmod 755 /usr/local/bin/rrsync
  else dur "rrsync bulunamadı: sudo apt install --reinstall rsync, sonra yeniden çalıştır"; fi
fi
RRSYNC="$(command -v rrsync)"

id "$KIM" > /dev/null 2>&1 || useradd --create-home --shell /bin/sh --comment 'Tekrar yayını (GitHub)' "$KIM"
# "*": no password can ever match, while a locked account ("!") would refuse the key as well.
usermod --password '*' "$KIM"
chown -R "$KIM": "$klasor"
chmod -R a+rX "$klasor"
su "$KIM" -c "test -w '$klasor'" || dur "$KIM bu klasöre ulaşamıyor (üst klasörlerden biri kapalı): $klasor"

gecici="$(umask 077 && mktemp -d)"
trap 'rm -rf "$gecici"' EXIT
ssh-keygen -q -t ed25519 -N '' -C github-yayin -f "$gecici/anahtar"
# root's own file: the key's user cannot loosen its own limits.
install -d -m 755 -o root -g root "$(dirname "$YETKI")"
printf 'command="%s -wo %s",restrict %s\n' "$RRSYNC" "$klasor" "$(cat "$gecici/anahtar.pub")" > "$gecici/yetki"
install -m 644 -o root -g root "$gecici/yetki" "$YETKI"

ayar="$(sshd -T 2> /dev/null || true)"
kapi="$(awk '$1 == "port" { print $2; exit }' <<< "$ayar")"
izinliler="$(awk '$1 == "allowusers" || $1 == "allowgroups"' <<< "$ayar")"

echo
echo "✓ Kuruldu. $KIM yalnız şu klasöre dosya yazabilir: $klasor"
if [[ -n "$izinliler" ]]; then
  echo "⚠ SSH ayarında girebilecekler tek tek sayılmış; $KIM listede yoksa ekle:"
  while read -r satir; do echo "    $satir"; done <<< "$izinliler"
fi
cat <<YAZ

GitHub › Settings › Environments › yayin sayfasına bunları yaz.

Environment variables:
  DEPLOY_HOST   bu sunucuya ssh ile bağlanırken yazdığın IP adresi
  DEPLOY_USER   $KIM
YAZ
[[ -n "$kapi" && "$kapi" != 22 ]] && echo "  DEPLOY_PORT   $kapi"
cat <<YAZ

Environment secrets:
  DEPLOY_KNOWN_HOSTS (tek satır):
$(cut -d ' ' -f 1,2 /etc/ssh/ssh_host_ed25519_key.pub)

  DEPLOY_SSH_KEY (BEGIN ve END satırlarıyla birlikte hepsi):
$(cat "$gecici/anahtar")

Gizli kısım bir daha gösterilmez ve bu sunucuda kalmadı. Kopyaladıktan sonra "clear" yaz.
Kaybedersen bu komutu yeniden çalıştır: yenisini üretir, eskisi geçmez olur.
YAZ
