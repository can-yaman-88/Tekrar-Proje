# Terminal açmadan yayına alma

GitHub'daki **Actions → Yayına al → Run workflow** düğmesi, bilgisayarından
`npm run deploy:backend` ile yaptığın işi ve web sitesini sunucuna koyma işini
GitHub'ın kendi makinesinde yapar. Kendiliğinden hiç çalışmaz; yalnız sen düğmeye
basınca başlar. Aynı işi sunucuda elle yapmak için: [sunucuda-yayin.md](sunucuda-yayin.md).

## Her yayında

- **deneme** (varsayılan): hiçbir şeyi değiştirmez. Supabase'e gidecek
  migration'ları ve fonksiyonları listeler, web'i derleyip indirilebilir dosya
  olarak saklar.
- **sunucu**: Supabase'e şemayı, fonksiyon sırlarını ve Edge Function'ları gönderir.
- **web**: web'i derler ve sunucundaki site klasörüne gönderir.
- **hepsi**: ikisi birden.

Önce **deneme** çalıştırıp listeye bakmak, sonra asıl yayını yapmak en güvenlisi.

## GitHub'da bir kez yapılacaklar

Repo → **Settings → Secrets and variables → Actions**.

**Secrets** sekmesine:

| Ad | Nereden |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | supabase.com → Account → Access Tokens → yeni token |
| `SUPABASE_PROJECT_REF` | Supabase → Project Settings → General → Project ID |
| `SUPABASE_DB_PASSWORD` | projenin veritabanı şifresi |
| `VITE_SUPABASE_URL` | `https://<Project ID>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | Project Settings → API → `anon` anahtarı |
| `DEPLOY_SSH_KEY` | aşağıda üreteceğin yayın anahtarının özel kısmı (`tekrar-yayin` dosyası) |
| `DEPLOY_KNOWN_HOSTS` | aşağıdaki `ssh-keyscan` komutunun çıktısı |

Sunucuda kendi yapay zekâ anahtarın da kalacaksa `LLM_PROVIDER`,
`OPENROUTER_API_KEY` gibi sırları da ekleyebilirsin. Boş bıraktıkların atlanır,
Supabase'deki değer olduğu gibi kalır.

**Variables** sekmesine:

| Ad | Değer |
|---|---|
| `DEPLOY_HOST` | sunucunun adresi. Alan adın Cloudflare gibi bir vekilin arkasındaysa SSH oradan geçmez; o zaman sunucunun IP adresini yaz |
| `DEPLOY_USER` | `tekrar-yayin` |
| `DEPLOY_PORT` | SSH 22 dışında bir kapıdaysa o numara; değilse ekleme |

İsteğe bağlı ama önerilir: **Settings → Environments → yayin → Required reviewers**
altına kendini ekle. Böylece düğmeye basılsa bile iş sen onaylamadan başlamaz.

## Sunucuda bir kez yapılacaklar

Amaç: GitHub'a verilen anahtar sunucuda **yalnız site klasörüne dosya yazabilsin**,
başka hiçbir şey yapamasın (komut çalıştıramasın, başka klasöre giremesin).

1. Kendi bilgisayarında yayın için ayrı bir anahtar üret (şifresiz, yalnız bu iş için):

   ```bash
   ssh-keygen -t ed25519 -N "" -C "github-yayin" -f tekrar-yayin
   ```

   `tekrar-yayin` dosyası GitHub'daki `DEPLOY_SSH_KEY` sırrına gider,
   `tekrar-yayin.pub` sunucuya. İşin bitince ikisini de bilgisayarından silebilirsin.

2. Sunucuda ayrı, şifresiz girişi olmayan bir kullanıcı aç ve site klasörünü ona ver
   (`/var/www/tekrar` yerine sitenin gerçek klasörünü yaz):

   ```bash
   sudo adduser --disabled-password --gecos "" tekrar-yayin
   sudo chown -R tekrar-yayin: /var/www/tekrar
   ```

3. `rrsync` aracının yerini bul: `command -v rrsync`. Çıktı boşsa rsync paketinin
   eski sürümündesin; `/usr/share/doc/rsync/scripts/rrsync` dosyasını
   (`.gz` ile bitiyorsa önce açarak) `/usr/local/bin/rrsync` olarak kopyalayıp
   çalıştırılabilir yap.

4. Anahtarı kısıtlamalarla ekle (`/usr/bin/rrsync` yerine 3. adımdaki yolu yaz):

   ```bash
   sudo mkdir -p /home/tekrar-yayin/.ssh
   echo "command=\"/usr/bin/rrsync -wo /var/www/tekrar\",restrict $(cat tekrar-yayin.pub)" \
     | sudo tee /home/tekrar-yayin/.ssh/authorized_keys
   sudo chown -R tekrar-yayin: /home/tekrar-yayin/.ssh
   sudo chmod 700 /home/tekrar-yayin/.ssh && sudo chmod 600 /home/tekrar-yayin/.ssh/authorized_keys
   ```

   `command=` bu anahtarla girişte yalnız `rrsync`'in çalışmasını sağlar, `restrict`
   terminal açmayı ve yönlendirmeleri kapatır, `rrsync -wo` de yalnız o klasöre
   yazmaya izin verir.

5. Kendi bilgisayarında sunucunun parmak izini al ve `DEPLOY_KNOWN_HOSTS` sırrına yapıştır:

   ```bash
   ssh-keyscan -p 22 <DEPLOY_HOST>
   ```

6. Web sunucun (nginx, Caddy…) bilinmeyen yolları `index.html`'e düşürmeli. Site şu an
   çalışıyorsa bu büyük ihtimalle zaten ayarlı (nginx'te `try_files $uri /index.html;`).

Not otomasyonu (`automation/`) ve sunucudaki başka hiçbir şey bu düğmeden etkilenmez.

## SSH anahtarını GitHub'a vermek ne kadar riskli?

GitHub sırları şifreli durur ve iş günlüklerinde gizlenir. Repo herkese açık olsa da
başkalarının açtığı PR'lar bu sırları göremez; düğmeye yalnız repoya yazma yetkisi
olanlar basabilir. Asıl risk, GitHub hesabın ele geçirilirse anahtarın da kullanılabilmesi.
Yukarıdaki kısıtlamalarla o durumda bile yapılabilecek en kötü şey site klasörünün
üzerine yazmak olur; sunucunun geri kalanına girilemez.

| | GitHub sunucuya gönderir (bu PR) | Sunucu kendisi çeker |
|---|---|---|
| Nasıl | GitHub, sınırlı anahtarla dosyaları sunucuya yazar | Sunucudaki bir zamanlayıcı birkaç dakikada bir GitHub'daki son derlemeyi indirip klasöre koyar |
| GitHub'da duran | sunucuya giriş anahtarı (yalnız bir klasöre yazabilen) | sunucuya dair hiçbir şey |
| Kurulum | yukarıdaki 6 adım | sunucuya küçük bir betik ve zamanlayıcı, GitHub'a yayın paketi üreten bir adım |
| Ne zaman yayında | düğmeye basınca hemen | bir sonraki kontrolde |
| Ne zaman seçilir | şimdilik, kısa sürede kurmak için | GitHub'a hiçbir sunucu anahtarı vermek istemiyorsan ya da site okulun sunucusuna taşınınca okulun bilgi işlemi böyle isterse |

Supabase tarafı iki yolda da aynı: GitHub'da bir Supabase kişisel erişim anahtarı
durur ve bu anahtar hesabındaki projelere erişebilir. Hesabında Tekrar dışında projeler
varsa, Tekrar'ı ayrı bir Supabase hesabına almak bu riski küçültür.

## Güvenlik başlıkları (nginx)

Web sitesini sunan nginx, tarayıcıya güvenlik başlıkları da göndermeli
(güvenlik raporu R-08). Hazır blok ve adımlar:
[`docs/guvenlik/nginx-guvenlik.conf`](guvenlik/nginx-guvenlik.conf). Bunu
GitHub'daki yayın düğmesi yapmaz; sunucuda bir kez sen eklersin.
