# tekrar-sync — Yerel Notlar Eşitleyici

Bilgisayarındaki `Notlar` klasörü (`~/İndirilenler/Notlar`) ile Rondelet arasında iki yönlü çalışan, yalnızca Python 3 standart kütüphanesini kullanan hafif eşitleme istemcisidir.

## Neler eşitlenir?

| Yön | Kapsam | Yerel konum |
| --- | --- | --- |
| Rondelet ⇄ Yerel | `memory/**/*.md` ve `_Genel/**/*.md` | `<Notlar kökü>/memory/...`, `<Notlar kökü>/_Genel/...` |
| Rondelet → Yerel | Kütüphanedeki üretilen ve öğrenciye ait PDF'ler | `<Notlar kökü>/<DERS>/Notlar/` (sınav/cevap anahtarı rolleri `<Notlar kökü>/<DERS>/Sınavlar/`) |

### Güvenlik ve çakışma kuralları
- **Hiçbir tarafta silme yapılmaz.** Yerelde ya da Rondelet'te silinen dosya diğer taraftan silinmez.
- **İki taraflı çakışma:** Aynı dosya son eşitlemeden beri hem yerelde hem Rondelet'te değiştiyse, sunucudaki sürüm asıl yola yazılır; yerel sürümün `dosya (çakışma YYYY-AA-GG SSdd).md` kopyası hem yerelde tutulur hem Rondelet'e yüklenir.
- **Sıkı izin kontrolü:** Jeton dosyası (`~/.config/tekrar-sync/token`) `600` iznine sahip değilse istemci çalışmaz.
- **Kök klasör koruması:** Notlar kökü dışına hiçbir dosya yazılmaz; üst klasör (`..`) ve kök dışına çıkan sembolik bağlar reddedilir.
- **Çevrimdışı çalışma:** Ağ erişilemiyorsa hata vermeden sessizce çıkar (`0`).

## Kurulum

### 1. Jeton oluştur
Rondelet web uygulamasında **Ayarlar → Notlar eşitlemesi** kartından yeni bir jeton oluştur. Jeton yalnızca bir kez gösterilir; gizli tut ve hiçbir depoya ekleme.

Depo klasöründe şunu çalıştır (bash, zsh ve fish'te aynı). Jetonu sorar, ekranda göstermez ve
`~/.config/tekrar-sync/token` dosyasına baştan `600` izniyle yazar; jeton komut geçmişine girmez.
`--server-url` verilince `config.json` yoksa varsayılanlarla yazılır:

```bash
python3 automation/tekrar-sync/tekrar_sync.py --setup --server-url https://<PROJE_REF>.supabase.co/functions/v1/agent-sync
```

`server_url` `https://` ile başlamalıdır (düz `http://` yalnız bu bilgisayardaki bir sunucu için kabul edilir).

### 2. Yapılandırma dosyasını gözden geçir
`~/.config/tekrar-sync/config.json` (ders klasörlerini `course_dirs` ile eşle):

```json
{
  "root": "~/İndirilenler/Notlar",
  "server_url": "https://<PROJE_REF>.supabase.co/functions/v1/agent-sync",
  "course_dirs": {
    "ME 202": "Termodinamik",
    "MATH 212": "Calculus_II"
  }
}
```

- `root`: Yerel Notlar kök klasörü (varsayılan `~/İndirilenler/Notlar`).
- `server_url`: Rondelet'teki `agent-sync` Edge Function adresi (Ayarlar kartındaki kurulum komutunda hazır gelir).
- `course_dirs`: İsteğe bağlı ders kodu / adı → yerel klasör adı eşlemesi.

### 3. İlk deneme ve başlangıç aktarımı
Önce hiçbir dosya yazmadan deneme yap:

```bash
python3 automation/tekrar-sync/tekrar_sync.py --once --dry-run
```

Mevcut yerel `memory/` notlarını ilk kez Rondelet'e göndermek için:

```bash
python3 automation/tekrar-sync/tekrar_sync.py --seed memory --verbose
```

Tek seferlik tam eşitleme:

```bash
python3 automation/tekrar-sync/tekrar_sync.py --once --verbose
```

### 4. systemd (`--user`) ile otomatik çalıştırma
Açılışta bir kez ve ardından 10 dakikada bir otomatik eşitleme için servis dosyalarındaki `ExecStart` yolunu kendi depo konumuna göre düzenleyip etkinleştir:

```bash
mkdir -p ~/.config/systemd/user
cp automation/tekrar-sync/tekrar-sync.service ~/.config/systemd/user/
cp automation/tekrar-sync/tekrar-sync.timer ~/.config/systemd/user/
# Gerekirse ~/.config/systemd/user/tekrar-sync.service içindeki ExecStart yolunu güncelle.
systemctl --user daemon-reload
systemctl --user enable --now tekrar-sync.timer
systemctl --user list-timers tekrar-sync.timer
```

## Birim testleri

```bash
python3 -I -m unittest discover automation/tekrar-sync
```
