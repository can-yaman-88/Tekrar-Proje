# Yeni sürümü sunucuda yayına al

Terminalden, elle. Aynı işi yapan düğme: [yayin.md](yayin.md). Komutlar sırayla, her biri bitince sonraki.
Bir satır beklenenden farklı bir şey yazarsa dur: o ana kadar yaptıkların siteyi bozmaz.

Yaklaşık 20 dakika. Siteyi kullanan biri varsa en çok bir iki saniye boş sayfa görür.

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

Bu sürümde dört dosya görünmeli, hepsi `20261227` ile başlar. Daha çok görünürse durma sebebi değil ama
bir önceki sürüm hiç yayına çıkmamış demektir: 2. adımdaki `LLM_PROJECT_KEY_USERS` satırını mutlaka yap.
Sonra gönder, sorunca `y`:

```bash
npm run deploy:backend
```

Sonunda `✓ Backend yayında` yazar. Buraya kadar site eski görünümünde çalışmayı sürdürür.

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

"Yayındaki site" satırında, en üstteki "Klasördeki kod" satırındaki yedi harfli kod yazmalı. Sonra siteyi yenileyip dene:

1. Menüde beş bölüm var, Bugün'de sıradaki iş görünüyor.
2. Hafta açılıyor, görevlerin yerinde.
3. Asistan'a kısa bir soru: cevap geliyor.
4. Ayarlar › Görünüm ve bildirimler › Kullandığın bölümler: daha önce açık olanlar açık.

## Geri dönmek

[geri-donus.md](geri-donus.md). Site için iki komut, veri değişmez.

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
