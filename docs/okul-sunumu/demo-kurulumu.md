# Demo kurulumu

Sunumu kendi Rondelet hesabınla değil, ayrı bir demo projesiyle yap. Böylece ekranda senin notların,
derslerin ya da e-postaların görünmez. Bir demoda yanlış bir düğmeye basılırsa da gerçek verin
etkilenmez.

Bu kurulum bir kez yapılır, yaklaşık bir saat sürer. Sunumdan en az iki gün önce yap.

## 1. Ayrı bir Supabase projesi aç

1. [supabase.com](https://supabase.com) panosunda **New project** ile yeni bir proje aç. Adı
   örneğin `tekrar-demo` olsun. Bölge olarak gerçek projendekini seç. Ücretsiz plan yeterli.
2. Veritabanı şifresini bir yere not et.
3. Projenin **Project ref** değerini not et (Project Settings → General).

Ücretsiz kademedeki bir proje bir hafta kullanılmazsa durdurulur. Sunumdan bir gün önce panodan
açık olduğunu kontrol et.

## 2. Şemayı ve sunucu fonksiyonlarını yükle

Demoda Dış Asistan sayfasının, Verilerim kartının ve okul e-postası kuralının görünmesi için,
1–6. PR'ları birleştirdiğin dalda çalış. Henüz birleştirmediysen bu adımları birleştirdikten sonra
yap.

Bilgisayarında, depo klasöründe:

```bash
npx supabase link --project-ref <demo-projesinin-ref'i>
scripts/deploy-backend.sh
```

`deploy-backend.sh` önce şemayı, sonra sunucu fonksiyonlarını yükler. Yapay zekâ anahtarlarını
`supabase/functions/.env` dosyasından okur. Demo projesinde yalnızca demo hesapları olacağı
için buraya kendi anahtarını koymanın sakıncası yok: anahtarı demoda yalnızca sen kullanırsın.

**Bitince mutlaka gerçek projene geri bağlan.** Yoksa bir sonraki `deploy-backend.sh` gerçek
projen yerine demo projesine gider:

```bash
npx supabase link --project-ref <gerçek-projenin-ref'i>
```

## 3. Demo verisini yükle

1. [`supabase/scripts/okul-demo.sql`](../../supabase/scripts/okul-demo.sql) dosyasını aç.
2. `v_password` satırına en az 8 karakterlik bir demo şifresi yaz. Bu şifreyi başka hiçbir yerde
   kullanma ve dosyayı bu hâliyle commit etme.
3. Demo projesinin panosunda **SQL Editor**'ü aç, dosyanın tamamını yapıştır ve **Run**'a bas.
   Sonunda "Demo hazır: 3 öğrenci, 12 ders, … görev" yazmalı.

Betik, demo dışında 3'ten fazla hesap olan bir projede çalışmayı reddeder. Gerçek projende
yanlışlıkla çalıştırırsan hiçbir şey değiştirmeden durur.

Demo hesapları:

| Hesap | Bölüm | Dersler |
|---|---|---|
| `deniz.makine@tekrar.test` | Makine Mühendisliği | Dynamics, Thermodynamics I, Differential Equations, Strength of Materials |
| `ece.endustri@tekrar.test` | Endüstri Mühendisliği | Operations Research I, Probability, Linear Algebra, Economics |
| `kerem.bilgisayar@tekrar.test` | Bilgisayar Mühendisliği | Data Structures, Computer Organization, Discrete Math, Digital Design |

Her hesapta: haftalık ders programı, geçmiş ara sınavlar, 12–21 gün sonraki finaller, son bir
haftada tamamlanmış görevler ve çalışma süreleri, dünden kalmış bir görev ve bugünün görevleri.

## 4. Web uygulamasını demo projesine bağla

`web/.env.local` dosyası oluştur (bu dosya git'e girmez):

```
VITE_SUPABASE_URL=https://<demo-projesinin-ref'i>.supabase.co
VITE_SUPABASE_ANON_KEY=<demo projesinin anon anahtarı>
```

Anon anahtarı panoda Project Settings → API altında. Sonra:

```bash
cd web
npm install
npm run dev
```

Tarayıcıda `http://localhost:5173` açılır. `deniz.makine@tekrar.test` ve demo şifresiyle giriş
yapabildiğini kontrol et.

## 5. Okul e-postası kuralını göstermek istersen

Kayıt formunun yalnızca okul e-postasını kabul ettiğini göstermek için demo projesinde de okul
e-postası kuralı (3. PR) yüklü olmalı. O zaman demoda `ornek@gmail.com` ile kayıt denemesi
"Kayıt şimdilik yalnızca okul e-postasıyla açık." uyarısını verir. Demo hesapları bu kurala
takılmaz, çünkü betik onları doğrudan veritabanına yazar.

## 6. Dış yapay zekâ bağlantısı (isteğe bağlı)

Claude veya ChatGPT'yi demo hesabına bağlamak ek ayar ister:

- Panoda Authentication → OAuth Server: açık, yetki sayfası yolu `/oauth/consent`, dinamik
  kayıt açık.
- Authentication → URL Configuration: Site URL `http://localhost:5173`.
- Claude'a eklenecek adres: `https://<demo-projesinin-ref'i>.supabase.co/functions/v1/mcp-server`.

Bu ayarları ben deneyemedim. Kurulum tutmazsa bu adımı demoda ekran kaydıyla göster
(bkz. [demo-akisi.md](demo-akisi.md)).

## 7. Sunumdan bir gün önce

1. Demo projesinin panoda açık olduğunu kontrol et.
2. `okul-demo.sql`'i yeniden çalıştır: tarihler bugüne göre yeniden kurulur, "bugün" görevleri
   doğru güne düşer.
3. Demo akışını baştan sona bir kez dene ve ekran kaydını al.
