# Tek tuşla yayın

GitHub'da **Actions › Yayına al › Run workflow**: veritabanını, sunucu fonksiyonlarını ve siteyi GitHub'ın
bilgisayarı yayına alır. Terminal açmazsın. Kendiliğinden hiç çalışmaz, yalnız sen basınca başlar.

Kurmak bir kez, yaklaşık 20 dakika. Kurmasan da olur: [elle yayın](sunucuda-yayin.md) aynı işi yapar ve düğmeden sonra da
çalışmayı sürdürür.

**Ne zaman kur:** bir yayının ortasında değil, [riskini](#riski-ne) okuduktan sonra.

Üç bölüm var. 1 ve 2 veritabanı ile fonksiyonlara yeter; orada durursan site indirilebilir bir dosya olarak hazırlanır, sunucuya
sen koyarsın. 3. bölüm siteyi de göndertir.

## 1. GitHub'da kapıyı aç (3 dakika)

[Depo](https://github.com/can-yaman-88/Tekrar-Proje) › **Settings › Environments › New environment**. Adı tam olarak `yayin`,
sonra **Configure environment**. Açılan sayfada:

1. **Required reviewers**'ı işaretle, kendi kullanıcı adını ekle. **Prevent self-review** kapalı kalsın. **Save protection rules**.
2. **Deployment branches and tags**: **Selected branches and tags** › **Add deployment branch or tag rule** › `main`.

Böylece aşağıdaki sırları yalnız ana daldaki yayın işi, o da sen onaylayınca okuyabilir. Sırları **Settings › Secrets and variables ›
Actions** altına yazma: oradakini her daldaki her iş okuyabilir.

## 2. Supabase'i bağla (10 dakika)

Aynı `yayin` sayfasında, **Environment secrets › Add environment secret** ile beş sır:

| Ad | Değer |
|---|---|
| `SUPABASE_PROJECT_REF` | Supabase › **Project Settings › General › Project ID** |
| `SUPABASE_ACCESS_TOKEN` | aşağıda üreteceğin anahtar |
| `SUPABASE_DB_PASSWORD` | veritabanı şifresi. Bilmiyorsan **Database › Settings › Reset database password** ile yenile; Rondelet bu şifreyi başka yerde kullanmaz |
| `VITE_SUPABASE_URL` | sunucudaki `web/.env` dosyasından |
| `VITE_SUPABASE_ANON_KEY` | sunucudaki `web/.env` dosyasından |

Son ikisini sunucuda şu satır yazar: `grep -h VITE_SUPABASE /var/www/tekrar-web/web/.env*`

**Erişim anahtarı:** [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens) › yeni anahtar.

- Kapsam: yalnız Rondelet'in projesi.
- İzinler: **Project settings**, **API keys** ve **API key secrets** için *Read only*; **Edge Functions** ve
  **Edge function secrets** için *Read and write*. Başka hiçbir izin verme.
- Süre: en çok bir yıl. Bitince düğme "yetki" hatası verir, yenisini üretip aynı sırra yazarsın.

Yapay zekâ anahtarlarını (`OPENROUTER_API_KEY` gibi) buraya yazmana gerek yok: Supabase'deki değerler olduğu gibi kalır.

**Dene:** Actions › Yayına al › Run workflow › **deneme**. İş durup onayını bekler: **Review deployments › yayin › Approve and
deploy**. Yeşil bitmeli ve hiçbir şeyi değiştirmez. Günlüğünde gidecek veritabanı dosyaları yazar.

## 3. Sunucuya yol aç (5 dakika)

nginx'in siteyi hangi klasörden sunduğunu bul:

```bash
grep -rn "root " /etc/nginx/sites-enabled/
```

Sonra o klasörü yazarak:

```bash
cd /var/www/tekrar-web
sudo bash scripts/yayin-kur.sh /sitenin/klasoru
```

Komut yalnız bu iş için `tekrar-yayin` adlı bir kullanıcı açar, site klasörünü ona verir, yalnız o klasöre yazabilen bir anahtar
üretir ve GitHub'a yazacaklarını ekrana döker. Hepsi `yayin` sayfasına gider:

- **Environment variables:** `DEPLOY_HOST` (sunucuya ssh ile bağlanırken yazdığın IP adresi; site adresi değil), `DEPLOY_USER`.
  `DEPLOY_PORT` yalnız komut yazdıysa.
- **Environment secrets:** `DEPLOY_KNOWN_HOSTS` ve `DEPLOY_SSH_KEY` (BEGIN ve END satırlarıyla birlikte).

Kopyalayınca `clear` yaz. Gizli anahtar sunucuda kalmaz ve bir daha gösterilmez.

"Projenin kendisi de duruyor" deyip durursa: [Site projenin içinden sunuluyorsa](#site-projenin-içinden-sunuluyorsa).

## Her yayında

1. Sunucuda `npm run canli:kontrol`. **"Sunucuya yazılı adres bu site" satırı ✓ olmadan devam etme**: adres yanlışsa yeni
   fonksiyonlar kendi siteni dışarıda bırakır. Düzeltmesi hemen altında yazar.
2. `npm run yedek:al`.
3. **Run workflow › deneme**. Listede yalnız beklediğin veritabanı dosyaları olmalı.
4. **Run workflow › hepsi**, onayla. Önce veritabanı ve fonksiyonlar gider, sonra site için bir onay daha ister.
5. Siteyi yenile, sürümü gör: Ayarlar › Oturum. Bir şey bozulduysa: [geri-donus.md](geri-donus.md).

| Seçenek | Ne yapar |
|---|---|
| **deneme** | Hiçbir şeyi değiştirmez, neyin gideceğini yazar |
| **sunucu** | Veritabanı ve fonksiyonlar |
| **web** | Yalnız site |
| **hepsi** | İkisi, sırayla: sunucu kısmı yeşil bitmezse site gitmez. Site sırası gelince bir kez daha onay ister |

## Olmadıysa

| Yazan | Yapılacak |
|---|---|
| `Eksik sırlar` | Adı yazan sır `yayin` ortamında yok. Repo sırlarına yazılmışsa oraya taşı. |
| Supabase yetki hatası (401, 403) | Anahtarın süresi bitmiş ya da izni eksik: 2. bölümdeki izinlerle yenisini üret. |
| `password authentication failed` | `SUPABASE_DB_PASSWORD` yanlış. |
| `Sunucuya ulaşılamadı ya da anahtar kabul edilmedi` | `DEPLOY_HOST` IP adresi mi? SSH kapısı dışarı açık mı? Anahtarı `yayin-kur.sh` ile yenile. Site bu sırada olduğu gibi durur. |
| `Sunucu ayarları yok` | 3. bölüm yapılmamış. Derleme işin sayfasında **tekrar-web** dosyası olarak durur. |

Veritabanı gidip fonksiyonlar yarıda kaldıysa korkma: eski site yeni veritabanıyla çalışır. Nedenini düzeltip **sunucu**'yu yinele.

## Riski ne?

Düğme, bugün yalnız sende olan üç anahtarı GitHub'a da koyar. GitHub hesabını ele geçiren biri bunları kullanabilir:

| Anahtar | En kötü ihtimal | Neyle sınırlı |
|---|---|---|
| Veritabanı şifresi | Bütün verin okunur, değiştirilir ya da silinir | Yalnız senin onayınla ve yalnız ana daldan |
| Supabase erişim anahtarı | Fonksiyonların ve sırlarının değişmesi | Tek proje, beş izin, süreli |
| Sunucu anahtarı | Site klasörünün üzerine yazılması: sahte bir giriş sayfası | Tek klasör, yalnız yazma; komut çalıştıramaz, dosya okuyamaz |

- **En çok işe yarayan önlem:** GitHub hesabında iki adımlı giriş (Settings › Password and authentication) ve depoya senden başka
  kimsenin yazma yetkisi olmaması. Onay adımı, senin adına kod gönderen bir programın yayın yapmasını engeller; hesabın kendisi
  çalınırsa engellemez.
- **Sunucu tarafı:** GitHub'ın adresleri değiştiği için bu yol SSH'ın dışarıdan ulaşılabilir olmasını ister; SSH'a yalnız
  anahtarla girilmeli. SSH dışarıya kapalıysa 1. ve 2. bölüm yine çalışır, siteyi elle koyarsın.
- Bu anahtarın sınırlı olması sunucunun geri kalanını korumaz: güvenlik duvarı, güncel yazılım ve kapalı yönetim panelleri her
  sunucuda ayrıca gerekir.
- Depo herkese açık olduğu için bu işin günlüğünü herkes okuyabilir. Sırlar günlükte gizlenir; başkasının açtığı bir PR onları göremez.

**Daha az riskli yol** düğmeyi hiç kurmamaktır: elle yayın aynı işi yapar. Düğmenin kazandırdığı, terminal açmamak ve adım atlamamak.

## Vazgeçersen

1. Sunucuda: `sudo bash scripts/yayin-kur.sh --kaldir`. Anahtar o an geçmez olur, kullanıcı silinir, site yerinde kalır.
2. Supabase › Access Tokens: anahtarı sil. Veritabanı şifresini yenile.
3. GitHub › Settings › Environments › `yayin` › **Delete environment**.

## Site projenin içinden sunuluyorsa

nginx'in klasörü projenin kendisiyse (`/var/www/tekrar-web`) GitHub'daki anahtar oraya yazamamalı: aynı yerde `.env` dosyaları ve
gece çalışan betikler var. Siteye ayrı bir klasör ver:

```bash
sudo mkdir -p /var/www/tekrar-site
sudo cp -r /var/www/tekrar-web/web/dist/. /var/www/tekrar-site/
```

nginx'teki site bloğunda `root` satırını `root /var/www/tekrar-site;` yap, sonra `sudo nginx -t && sudo systemctl reload nginx`.
Siteyi yenile: aynı görünmeli. Artık `sudo bash scripts/yayin-kur.sh /var/www/tekrar-site`. Elle yayında derlemeyi bu klasöre
kopyalarsın ([nasıl](sunucuda-yayin.md#site-başka-bir-klasörden-sunuluyor)).

Klasör `web/dist`'in kendisiyse taşımak gerekmez, ama siteyi elle derlerken ya da geri koyarken başına `sudo` gerekir; geri
koyduktan sonra `yayin-kur.sh`'i yeniden çalıştır.

## Denenen ve denenemeyen

Denendi (28 Aralık 2026, gerçek bir SSH sunucusuyla; GitHub'daki testlerde her değişiklikte yinelenir): kurulum, siteyi gönderme,
anahtarın komut çalıştıramaması, dosya okuyamaması ve klasörün dışına çıkamaması, yanlış parmak izinde durma, kaldırma.

Denenemedi: düğmenin kendisi hiç basılmadı. Supabase'in izin listesi Supabase'in belgelerinden alındı, gerçek projede ilk kez senin
**deneme** ve **sunucu** çalıştırmanla görülecek.

## Güvenlik başlıkları (nginx)

Siteyi sunan nginx tarayıcıya güvenlik başlıkları da göndermeli (güvenlik raporu R-08). Hazır blok ve adımlar:
[`docs/guvenlik/nginx-guvenlik.conf`](guvenlik/nginx-guvenlik.conf). Bunu düğme yapmaz; sunucuda bir kez sen eklersin.
