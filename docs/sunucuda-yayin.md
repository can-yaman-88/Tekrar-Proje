# Yeni sürümü sunucuda yayına al

Terminalden, elle. Aynı işi yapan düğme: [yayin.md](yayin.md). Komutlar sırayla, her biri bitince sonraki.
Bir satır beklenenden farklı bir şey yazarsa dur: o ana kadar yaptıkların siteyi bozmaz.

Yaklaşık 20 dakika. Siteyi kullanan biri varsa en çok bir iki saniye boş sayfa görür.

**Bu sürümde:** kapatılan bölüm sunucuda da durur, çalışma düzeni seçilir. Veritabanına iki dosya eklenir
(`20261229090000`, `20261229100000`). Sıra önemli: önce veritabanı ve fonksiyonlar (4. adım), sonra site (5. adım).
Tersinde yeni site çalışma düzenini bulamaz ("Bu ayar için veritabanı güncellemesi gerekiyor" yazar) ve Aralıklı
tekrar kapatılamaz.

**Yayından önce sitede bir kez bak:** Ayarlar › Görünüm ve bildirimler › Kullandığın bölümler. Bugüne kadar
kapalı bölüm yalnız menüden gidiyordu, arkada işini sürdürüyordu. Bu sürümden sonra gerçekten durur, eski kayıtlar silinmez:

| Kapalıysa | Yayından sonra |
|---|---|
| Dış Asistan | Bağladığın yapay zekâ Tekrar'da hiçbir şey okuyamaz ve yazamaz. Bağlantı durur, açınca sürer. |
| Not otomasyonu | İzlenen klasöre konan yeni not işlenmez, açılınca alınır. |
| Defter, Kartlar | Değerlendirme ve oturum notu deftere madde yazmaz, hatalardan kart çıkmaz. |
| Diğerleri | Bağladığın yapay zekâ o bölümü okuyamaz ve yazamaz. |

Çalışmasını istediğin bir bölüm kapalı görünüyorsa yayından önce aç.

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
- Kendi terminalinde çalıştır. Bir yapay zekâ ajanı çalıştırırsa veritabanı güncelken de "geride" yazar: Supabase
  aracı ajanlara başka biçimde cevap verir.

## 2. Eksik varsa tamamla

Yalnız `canli:kontrol` yanına ✗ koyduysa:

| Yazdığı | Yapılacak |
|---|---|
| `Supabase'e bağlanılamadı` | `npx supabase login`. Sonra yine aynısını yazıyorsa `npx supabase link --project-ref <Project ID>` ve `canli:kontrol`'ü yinele. |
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

Bu sürümde iki dosya görünmeli:

```
Would push these migrations:
 • 20261229090000_modules_on_server.sql
 • 20261229100000_study_style.sql
```

- `20261227` ile başlayanlar da görünürse durma sebebi değil, ama bir önceki sürümün veritabanı adımı yapılmamış
  demektir. Aynı komut hepsini sırayla gönderir; 2. adımdaki `LLM_PROJECT_KEY_USERS` satırını mutlaka yap.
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
oraya kopyala. Hangisi olduğunu görmek için: `grep -rn "root " /etc/nginx/sites-enabled/`

## 6. Bak

```bash
npm run canli:kontrol
```

"Yayındaki site" satırında, en üstteki "Klasördeki kod" satırındaki yedi harfli kod yazmalı, altında da
`✓ Veritabanı bu kodla aynı (20261229100000)`. Sonra siteyi yenileyip dene:

1. Menüde beş bölüm var, Bugün'de sıradaki iş görünüyor.
2. Hafta açılıyor, görevlerin yerinde.
3. Asistan'a kısa bir soru: cevap geliyor.
4. Ayarlar › Görünüm ve bildirimler › Kullandığın bölümler: daha önce açık olanlar açık. Listede yeni bir satır
   var, **Aralıklı tekrar**, ve o da açık.
5. Ayarlar › Planlama › Çalışma düzeni: **Anlatarak öğren** seçili. Bu sürümden önce açılmış her hesap böyle kalır;
   yeni hesaplar "Çalış ve soru çöz" ile başlar.
6. Bağladığın bir yapay zekâ varsa ona Tekrar'dan bir şey sor: okuyabiliyor.

## Geri dönmek

Genel yol: [geri-donus.md](geri-donus.md). Site için iki komut yeter, veri değişmez:

```bash
cd /var/www/tekrar-web
mv web/dist ~/tekrar-yeni-site
cp -a ~/tekrar-eski-site web/dist
```

Sorun sitede değil de asistan, değerlendirme ya da haftalık plandaysa fonksiyonları da eski sürümden gönder
(geri-donus.md, 3. adım; eski sürümün kodu `cat ~/tekrar-eski-site/surum.json` içindeki yedi harf, bu yayında
`bb48cc9` olmalı). Veritabanı geri alınmaz ve gerek yok.

**Eski site yeni veritabanıyla ne yapar?** Eskiden açılmış hesaplarda her şey bugünkü gibi çalışır. Üç fark kalır:

- Eski sitede "Aralıklı tekrar" ve "Çalışma düzeni" ayarları görünmez. Aralıklı tekrarı kapattıysan kapalı kalır,
  ama eski sitede başka bir bölümü açıp kapatırsan yeniden açılır.
- Düzenini yeni sitede değiştirdiysen eski site konuları yine "Anlatarak öğren" adımlarıyla gösterir. Kayıtların
  durur. En temizi, geri dönmeden önce düzeni "Anlatarak öğren"e almak.
- Veritabanı güncellendikten sonra açılan yeni hesaplar "Çalış ve soru çöz" düzeniyle başlar: ilk tekrar günü o
  düzene göre gelir, eski site ise eski adımları yazar.

Yeniden yeni sürüme geçmek için 5. adımı yinele. Fonksiyonları da eskiye aldıysan önce 4. adımı.

## Bu sürümde denenen ve denenemeyen

Denendi, yerel bir kopyada (28 Aralık 2026, önceki sürüm `bb48cc9` üzerine):

- 1, 3, 4, 5 ve 6. adımın komutları (`git pull` ve `yedek:al` dışında); yukarıdaki yazılar o çıktılardan. Supabase'in kendisi yerine
  aynı göçleri taşıyan yerel bir veritabanı vardı, fonksiyonların gönderimi yalnız sayıldı.
- İki yeni dosya dolu bir hesabın üstüne: dersler, görevler, konular ve ayarlar aynı kaldı, düzen "Anlatarak öğren" oldu.
- Eski sürümün bütün veritabanı denemeleri (1306 doğrulama) yeni veritabanında, eski hesapların düzeniyle: hepsi geçti.
  Eski kodun çağırdığı 178 veritabanı işlevinin hepsi yeni veritabanında duruyor.
- Siteyi geri koyan iki komut: `surum.json` yine eski kodu yazdı.

Denenemedi: gerçek Supabase projesi, `yedek:al` (yalnız GitHub'daki denemede, yerel Supabase'le çalışıyor), nginx,
fonksiyonları eski koddan geri göndermek, yayındaki site ve telefon uygulaması.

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
