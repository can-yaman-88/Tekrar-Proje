# Yeni sürümü sunucuda yayına al

Terminalden, elle. Aynı işi yapan düğme: [yayin.md](yayin.md). Komutlar sırayla, her biri bitince sonraki.
Bir satır beklenenden farklı bir şey yazarsa dur: o ana kadar yaptıkların siteyi bozmaz.

Yaklaşık 20 dakika. Siteyi kullanan biri varsa en çok bir iki saniye boş sayfa görür.

**Bu sürümde** üç iş birlikte çıkar, hepsi tek yayın:

- **Yeni ad:** uygulamanın adı Rondelet, simgesi R. Site adresi, `TEKRAR_` ile başlayan ayarlar, depo ve yapay zekâ
  bağlantısının adı aynı kalır: bağlı yapay zekâyı yeniden bağlaman gerekmez.
- **Güvenlik ve altyapı:** dış yapay zekâ her sohbette yeni kayıt açmaz, sunucuya yalnız kendi siten bağlanır, dosyalı
  değerlendirme önce onay ister, Google Takvim ve Gmail bağlantısı sıkılaşır.
- **İki hesap düzeltmesi:** gitmediğin ya da dönemi bitmiş dersler günün çalışma süresinden düşmez. Gidişat, arşivlediğin
  dersleri saymaz.

Veritabanına üç dosya eklenir (`20261230090000`, `20261230100000`, `20261230110000`), üçü de güvenlik ve altyapı için.
Sıra önemli: önce veritabanı ve fonksiyonlar (4. adım), sonra site (5. adım). Tersinde yeni site onay bekleyen
değerlendirmeyi ve yapay zekânın kaydını bulamaz.

**Bu sürümün tek şartı:** 4. adımdan önce `canli:kontrol` şunu yazmalı: `✓ Sunucuya yazılı adres bu site (TEKRAR_WEB_URL)`.
Yeni fonksiyonlar yalnız bu adresteki siteye cevap verir. Adres yanlışsa kendi siten dışarıda kalır. 2. adımda düzeltilir.

## 1. Kodu al, duruma bak

```bash
cd /var/www/tekrar-web
git status --short
git pull
npm ci
npm run canli:kontrol
```

- `git status --short` hiçbir şey yazmamalı.
- `canli:kontrol` yalnız bakar. "Veritabanı bu koddan geride" yazması normal, 4. adım onu düzeltir.
- `git status` "not a git repository" derse klasör bir git deposu değildir: `git status --short` ve `git pull`
  yerine [aşağıdaki üç satırı](#klasör-bir-git-deposu-değil) yap, sonra `npm ci` ile devam et.

## 2. Eksik varsa tamamla

Yalnız `canli:kontrol` yanına ✗ koyduysa:

| Yazdığı | Yapılacak |
|---|---|
| `Supabase'e bağlanılamadı` | `npx supabase login`. Sonra yine aynısını yazıyorsa `npx supabase link --project-ref <Project ID>` ve `canli:kontrol`'ü yinele. |
| `Rondelet'in adresi sunucuya yazılmamış` ya da `Sunucuya yazılı adres bu site değil` | **Bunu yapmadan 4. adıma geçme.** `npx supabase secrets set TEKRAR_WEB_URL=https://tekrar.worldofthecan.uk`, sonra `canli:kontrol`'ü yinele: satır ✓ olmalı. |
| `LLM_PROJECT_KEY_USERS tanımlı değil` | `npx supabase secrets set LLM_PROJECT_KEY_USERS=<hesap kimliğin>`. Kimlik: Supabase › Authentication › Users, kendi satırın, **User UID**. Yazmazsan sunucudaki yapay zekâ anahtarını sen de kullanamazsın. |
| `bubblewrap` yok | `sudo apt install bubblewrap` (yalnız not otomasyonu bu sunucuda çalışıyorsa) |
| Güvenlik başlıkları eksik | [nginx bloğu](guvenlik/nginx-guvenlik.conf). Yayını bekletmez, sonra da eklenir. |
| Son iki günde yedek yok | `npm run yedek:kur` |

`supabase/functions/.env` dosyası varsa içindeki yapay zekâ ayarları 4. adımda Supabase'e yeniden yazılır.
`grep LLM_MODEL supabase/functions/.env` satırı `google/gemini-2.5-flash` diyorsa o satırı sil: o model
1 Aralık'ta kapandı.

## 3. Yedek al, eski siteyi sakla

```bash
npm run yedek:al
rm -rf ~/tekrar-eski-site
cp -a web/dist ~/tekrar-eski-site
cat ~/tekrar-eski-site/surum.json
```

`✓ Yedek alındı` yazmadan devam etme. Eski siteyi yayın başına bir kez sakla: 5. adımdan sonra yinelersen yenisini saklamış olursun. Son satır 27 Aralık 2026'dan eski bir sitede "No such file" der, sorun değil.

## 4. Veritabanı ve sunucu fonksiyonları

Önce yalnız listele:

```bash
DRY_RUN=1 npm run deploy:backend
```

Bu sürümde üç dosya görünmeli:

```
Would push these migrations:
 • 20261230090000_outside_ai_one_record.sql
 • 20261230100000_checkin_previews.sql
 • 20261230110000_gcal_oauth_hardening.sql
```

- `20261229` ile başlayanlar da görünürse durma sebebi değil, ama bir önceki sürümün veritabanı adımı yapılmamış
  demektir. Aynı komut hepsini sırayla gönderir.
- `Remote database is up to date.` yazarsa veritabanı zaten yeni; yine de devam et, fonksiyonlar gidecek.

Sonra gönder. Bu komutu tek başına yapıştır, çünkü bir soru sorar
(`Do you want to push these migrations to the remote database?`): `y` yaz.

```bash
npm run deploy:backend
```

Sonunda `✓ Backend yayında` yazar. Arada "A new version of Supabase CLI is available" derse güncelleme, geç.
Buraya kadar site eski görünümünde çalışmayı sürdürür.

## 5. Site

```bash
cd web
npm ci
npm run build
cd ..
```

nginx siteyi `web/dist` klasöründen sunuyorsa yayın bitti. Başka bir klasörden sunuyorsa `web/dist` içeriğini
oraya kopyala ([nasıl](#site-başka-bir-klasörden-sunuluyor)). Hangisi olduğunu görmek için: `grep -rn "root " /etc/nginx/sites-enabled/`

`npm run build` Node sürümünden yakınırsa: [Sunucudaki Node 22'den eski](#sunucudaki-node-22den-eski).

## 6. Bak

```bash
npm run canli:kontrol
```

"Yayındaki site" satırında, en üstteki "Klasördeki kod" satırındaki yedi harfli kod yazmalı, altında da
`✓ Veritabanı bu kodla aynı (20261230110000)`, daha aşağıda da `✓ Fonksiyonlara yalnız bu site bağlanabiliyor`. Sonra
siteyi yenileyip dene:

1. Tarayıcı sekmesinde ve (bilgisayarda) menünün üstünde **Rondelet** yazıyor, logo R. Sekmedeki küçük simge bir süre T kalabilir:
   tarayıcı eskisini saklar, kendiliğinden değişir. Menüdeki **Tekrar** bölümü yerinde durur, o uygulamanın adı değil.
2. Menüde beş bölüm var, Bugün'de sıradaki iş görünüyor.
3. Hafta açılıyor, görevlerin yerinde. Gitmediğin derslerin olduğu günlerde eskisinden çok yer görünebilir.
4. Asistan'a kısa bir soru: cevap geliyor.
5. Günlük değerlendirme'ye küçük bir dosya ekleyip gönder: "Planı değiştirmeden önce" başlıklı bir liste çıkıyor,
   **Vazgeç, yazıya dön** deyince planında hiçbir şey değişmiyor.
6. Bağladığın bir yapay zekâ varsa, yeniden bağlamadan, iki ayrı sohbetten ona dersini sor: Asistan'da
   tek kayıt var, ikisi de onun içinde. Eskiden açılmış kayıtlar durur, istersen tek tek silersin.

**`✗ Site sunucu fonksiyonlarına bağlanamıyor` yazarsa** ya da site açılıp Asistan, değerlendirme ve plan hata veriyorsa
adres yanlıştır. Yeniden yayın gerekmez, bir iki dakikada düzelir:

```bash
npx supabase secrets set TEKRAR_WEB_URL=https://tekrar.worldofthecan.uk
npm run canli:kontrol
```

Siteyi `www` ile ya da başka bir adresten de açıyorsan onu da yaz (virgülle birden çok olur):
`npx supabase secrets set TEKRAR_ALLOWED_ORIGINS=https://ikinci.adres`

## Geri dönmek

Genel yol: [geri-donus.md](geri-donus.md). Site için iki komut yeter, veri değişmez:

```bash
cd /var/www/tekrar-web
mv web/dist ~/tekrar-yeni-site
cp -a ~/tekrar-eski-site web/dist
```

Site başka bir klasörden sunuluyorsa tek komut: [aşağıda](#site-başka-bir-klasörden-sunuluyor).

Sorun sitede değil de asistan, değerlendirme ya da haftalık plandaysa fonksiyonları da eski sürümden gönder
(geri-donus.md, 3. adım; eski sürümün kodu `cat ~/tekrar-eski-site/surum.json` içindeki yedi harf, bu yayında
`96f85d2` ya da `43bdf44` olmalı). Veritabanı geri alınmaz ve gerek yok.

**Eski site yeni veritabanıyla ne yapar?** Bugünkü gibi çalışır, adı da yine Tekrar yazar. İki fark kalır:

- Dosyalı değerlendirme yine sormadan uygulanır; onay ekranı yeni sitede.
- Yapay zekânın bütün sohbetleri eski sitede de tek kayıtta görünür. Fonksiyonları da eskiye alırsan her sohbet yine
  yeni kayıt açar ve sunucu her siteye cevap verir.

Yeniden yeni sürüme geçmek için 5. adımı yinele. Fonksiyonları da eskiye aldıysan önce 4. adımı.

## Bu sürümde denenen ve denenemeyen

Denendi, yerel bir kopyada (28 Aralık 2026, önceki sürüm `96f85d2` üzerine):

- Üç yeni dosya dolu bir hesabın üstüne: sohbetler, değerlendirme, takvim bağlantısı ve profil aynı kaldı.
- Önceki sürümün bütün veritabanı denemeleri yeni veritabanında: 1394'ü geçti, 1'i bilerek değişti (takvim bağlantısı
  kesilince takvimin kimliği artık silinmiyor, yeniden bağlanınca aynı takvime yazılsın diye). O kural yalnız sunucuyu
  ilgilendirir; eski site Google Takvim tablosunu kendisi okumaz.
- Yeni sürümün bütün denemeleri: site, fonksiyonlar, veritabanı, betikler ve site derlemesi.
- `canli:kontrol`'ün adres satırları: doğru, yanlış, eksik adres ve yabancı bir site.

Denendi, gerçek bir Chrome'da, örnek veriyle (GitHub'ın makinesinde önce `96f85d2`, aynı veritabanının üstüne bu sürüm):

- Yeni ad ve simge: giriş, şifre sıfırlama, menü, otuz kadar sayfa, pencereler ve kaydedilen PDF. Geniş ve telefon
  genişliği, açık ve koyu. Konsolda hata yok.
- İki hesap düzeltmesi, eski ve yeni site yan yana.
- Dosyalı değerlendirmenin onay ekranı: vazgeçince görevler değişmiyor, onaylayınca uygulanıyor (sahte bir yapay zekâ
  cevabıyla).
- Yayının ortası (4. ve 5. adımın arası): eski site yeni fonksiyonlarla hatasız açılıyor.
- Eski sürümde bağlanmış bir yapay zekâ: yeniden bağlanmadan okuyor, yazıyor, eski kodla verilen soruyu açıyor ve
  anahtarını kendisi yeniliyor. Araçlarının adları ve bağlantının adı aynı.

Denenemedi: gerçek Supabase projesi, gerçek bir Google hesabı, nginx, yayındaki site, gerçek Claude ya da ChatGPT
uygulaması ve gerçek bir telefon.

## Sunucun farklı kurulduysa

Bu rehber, depo `/var/www/tekrar-web` klasörüne klonlanmış ve nginx siteyi `web/dist`'ten sunuyor diye yazıldı.
Sunucun öyle değilse aşağıdakilerden biri, ikisi ya da üçü birden geçerlidir.

### Klasör bir git deposu değil

`git status` "not a git repository" der. Klasöre `git init` yapma: nginx bu klasörü sunuyorsa `.git` de dışarı
açılabilir. Depoyu bir kez başka bir yere klonla:

```bash
git clone https://github.com/can-yaman-88/Tekrar-Proje.git ~/tekrar-proje-github
```

1. adımda `git status --short` ve `git pull` yerine:

```bash
cd ~/tekrar-proje-github && git pull
bash scripts/kodu-getir.sh /var/www/tekrar-web
cd /var/www/tekrar-web
```

Sonra 1. adımın kalanıyla (`npm ci`, `npm run canli:kontrol`) devam et.

- Betik yalnız değişen ve yeni dosyaları yazar, GitHub'dan silinenleri siler. `.env` dosyalarına ve depoda hiç
  olmamış dosyalara dokunmaz.
- Klasörde elle değiştirilmiş ya da silinmiş bir dosya varsa hiçbir şey yapmadan durur ve onları sayar: `git status
  --short`'un boş çıkması gibi, önce onları ele al.
- Getirdiği sürümü klasördeki `.tekrar-kaynak` dosyasına yazar. `canli:kontrol`'ün "Klasördeki kod" satırı ve sitenin
  `surum.json`'ı kodu oradan okur.
- İlk seferde klasördeki sürümü `web/dist/surum.json`'dan bulur. O da yoksa yedi harfli kodu sen ver:
  `bash scripts/kodu-getir.sh /var/www/tekrar-web bb48cc9`.
- Fonksiyonları eski sürümden göndermek gerekirse ([geri-donus.md](geri-donus.md), 3. adım) `git worktree` satırlarını
  klonda çalıştır: `git -C ~/tekrar-proje-github worktree add ~/tekrar-eski-kod <kod>`, gönderme komutunu
  `/var/www/tekrar-web` içinde, sonunda `git -C ~/tekrar-proje-github worktree remove ~/tekrar-eski-kod`.

### Sunucudaki Node 22'den eski

`node --version` 22'den küçük bir sayı yazar. Kök klasördeki `npm ci`, `canli:kontrol`, yedek ve yayın betikleri
eski Node ile de çalışır, site derlemesi çalışmaz. 5. adımdaki dört satır yerine Docker'la derle:

```bash
docker run --rm -v "$PWD":/app -w /app/web node:22 sh -c 'npm ci && npm run build'
```

### Site başka bir klasörden sunuluyor

`grep -rn "root " /etc/nginx/sites-enabled/` `web/dist` dışında bir klasör yazar. 3. adım olduğu gibi çalışır:
`web/dist` bir önceki yayının derlemesidir. 5. adımın sonunda derlemeyi o klasöre kopyala. Eski dosyalar kalsın,
açık sekmeler onları ister; `index.html` en son gitsin:

```bash
site=<grep'in yazdığı klasör>
cp -r web/dist/assets/. "$site/assets/"
cp web/dist/favicon.svg web/dist/surum.json "$site/"
cp web/dist/index.html "$site/"
```

Geri dönmek bu düzende tek komut, veri değişmez: `cp -a ~/tekrar-eski-site/. "$site/"`

nginx o klasörde `/surum.json`'ı da açmalı, yoksa `canli:kontrol` yayındaki sürümü okuyamaz ("sürümünü söylemiyor"
der). Site bloğuna:

```nginx
location = /surum.json {
    add_header Cache-Control "no-cache";
    try_files /surum.json =404;
}
```

Güvenlik başlıklarını bir dosyadan `include` ediyorsan o satırı bu bloğa da yaz: `add_header` yazan bir blok
üsttekileri devralmaz. Sonra `sudo nginx -t && sudo systemctl reload nginx`. Site klasörü projenin kendisiyse nginx
yalnız `index.html`, `favicon.svg`, `surum.json` ve `assets/`'i açmalı, gerisini `index.html`'e düşürmeli: `.env`
dosyaları da orada.

## Sunucuyu taşıyorsan

Veritabanı, dosyalar ve sunucu fonksiyonları Supabase'de durur, taşınmaz. Sunucuda yalnız site ve gece işleri var.
İkisini aynı anda yapma: önce burada yayına al ve bak, sonra taşı.

1. Yeni sunucuya kur: Node 22, Docker, nginx, git. Depoyu `/var/www/tekrar-web` klasörüne klonla.
2. Eskisinden getir: `web/.env` (ya da `web/.env.local`, `web/.env.production`), varsa `supabase/functions/.env`,
   `~/tekrar-yedek` klasörü ve nginx'teki site bloğu.
3. Yeni sunucuda `npm ci`, `npx supabase login`, `npx supabase link --project-ref <Project ID>`, sonra 5. adım.
   4. adım gerekmez: veritabanı ve fonksiyonlar zaten yeni sürümde.
4. Alan adı eski sunucuyu gösterirken yeni siteyi sunucunun kendisinde dene:
   `curl -sk --resolve tekrar.worldofthecan.uk:443:127.0.0.1 https://tekrar.worldofthecan.uk/surum.json`
5. Alan adının kaydını yeni sunucuya çevir. Eskiyi birkaç gün açık tut: geri dönüş, kaydı geri çevirmektir.
6. Gece işleri tek yerde çalışsın: yenide `npm run yedek:kur`, eskide `npm run yedek:kur -- --kaldir`. Not otomasyonu
   eski sunucudaysa klasörünü ve servisini de taşı, eskisini durdur.

Alan adı aynı kalırsa giriş, Google bağlantıları ve dış yapay zekâ adresi değişmez. Alan adı da değişirse Supabase'deki
Site URL ve Redirect URLs, Google Cloud'daki dönüş adresi ve `TEKRAR_WEB_URL` sırrı yeni adrese göre düzelir.
