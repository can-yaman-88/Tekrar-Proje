# Tekrar

Mühendislik öğrencileri için çalışma planlayıcısı. İzlence (syllabus) PDF'inden dersleri,
haftalık konuları ve sınav tarihlerini çıkarır; haftalık görev planı üretir; her akşam
yazdığın serbest metinden ne yaptığını anlayıp planı günceller.

**Açık kaynak ve ücretsiz.** Tekrar'ın yapay zekâ özellikleri her öğrencinin kendi anahtarıyla
çalışır; Claude ya da ChatGPT üyeliği olan öğrenci onu dış yapay zekâ olarak bağlayıp ek ücret
ödemeden kullanabilir.

- **Katkı vermek istiyorsan:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Güvenlik açığı bildirmek için:** [SECURITY.md](SECURITY.md)
- **Lisans:** [GNU AGPL-3.0](LICENSE). Tekrar'ı alıp değiştirebilir ve yayınlayabilirsin;
  değiştirdiğin bir kopyayı internette başkalarına kullandırırsan değişikliklerini de aynı
  lisansla açman gerekir.

## Ne nerede

| Katman | Yer |
|---|---|
| Uygulama (Expo Router ekranları) | `src/app` — yalnızca yönlendirme, iş mantığı yok |
| Sayfalar / widget'lar / özellikler / varlıklar | `src/pages`, `src/widgets`, `src/features`, `src/entities` |
| Ortak altyapı (Supabase, React Query, tema, hata yönetimi) | `src/shared` |
| Başlangıç kurulumları | `src/core` |
| Veritabanı şeması ve RLS | `supabase/migrations` |
| Sunucu tarafı yapay zekâ | `supabase/functions` |
| Paylaşılan Zod sözleşmeleri | `supabase/functions/_shared/contracts` (uygulama `@contracts/*` ile kullanır) |
| Web uygulaması (masaüstü) | `web/` — aynı katmanlar, aynı sözleşmeler ve veritabanı tipleri; bkz. `web/README.md` |

Katmanlar arası import yönü ESLint ile zorunlu tutulur: `routes → core → pages → widgets →
features → entities → shared → contracts`. Ters yönde bir import derlemeyi değil, lint'i kırar.

## Geliştirme

```fish
npm install
npx supabase start                                               # yerel veritabanı + API
npx supabase functions serve --env-file supabase/functions/.env  # yapay zekâ fonksiyonları
npx expo run:android                                             # geliştirme derlemesi
```

`.env` (uygulama, `.env.example`'dan kopyala):

```
EXPO_PUBLIC_SUPABASE_URL=http://10.0.2.2:54321   # Android emülatörü için ana makine
EXPO_PUBLIC_SUPABASE_ANON_KEY=...                 # npx supabase status
```

`supabase/functions/.env` (sunucu sırları, uygulamaya gömülmez):

```
LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=...
LLM_MODEL=google/gemini-2.5-flash   # yapılandırılmış çıktı desteği şart
# İsteğe bağlı — asistanın genel web araması. Yoksa Vikipedi + OpenAlex + arXiv (anahtarsız) kullanılır.
BRAVE_SEARCH_API_KEY=...
TAVILY_API_KEY=...
```

Demo veri: `docker exec -i supabase_db_tekrar psql -U postgres < supabase/scripts/demo-data.sql`

## Kontroller

```fish
npx tsc --noEmit        # tip kontrolü
npx expo lint           # katman sınırları dahil
npx jest                # alan (domain) ve altyapı testleri (ayar: jest.config.js)
npx expo-doctor         # bağımlılık uyumu
npx supabase test db    # RLS ve veri bütünlüğü testleri (pgTAP, 835 test)
```

Edge Function testleri (Deno kurulu değilse Docker ile):

```fish
cd supabase/functions/_shared; and deno test; cd -               # ortak alan mantığı
# her fonksiyon kendi deno.json'uyla, kendi klasöründe denetlenir
for fn in daily-checkin generate-weekly-plan ingest-syllabus llm-models focus-timer assistant-chat file-text mcp-server
  cd supabase/functions/$fn; and deno check index.ts; and deno test --allow-all; cd -
end
docker run --rm -v (pwd)/supabase/functions:/fn -w /fn/daily-checkin denoland/deno:latest deno test planner.test.ts
```

**CI** (`.github/workflows/ci.yml`) her push ve PR'da üç işi koşar: uygulama (`npm ci`, tsc,
lint, Jest), Edge Functions (Deno testleri ve tip kontrolü) ve veritabanı (`supabase start`,
`supabase test db`; ardından `supabase gen types` çıktısı depodaki tiplerle karşılaştırılır,
fark varsa uyarı verir).

## Bilgisayardan bağımsız kullanım (barındırılan Supabase)

Yerel Supabase yalnızca bilgisayar açıkken ve aynı ağdayken çalışır. Telefonun her yerde
çalışması için backend'i buluta taşı — ücretsiz kademe kişisel kullanım için yeterli.

```fish
# 1. supabase.com'da hesap aç ve bir proje oluştur (bölge: Frankfurt önerilir)
npx supabase login                      # tarayıcıda onay ister
npx supabase link --project-ref <ref>   # panodaki Project ID

# 2. Şema + fonksiyonlar + sırlar
npm run deploy:backend

# 3. Uygulama ayarları (panodan: Project Settings → API)
cp .env.production.example .env.production   # URL ve anon key'i yaz

# 4. Bağımsız APK
npm run apk
adb install -r android/app/build/outputs/apk/release/app-release.apk
```

`npm run deploy:backend` şunları yapar: migration'ları gönderir, `supabase/functions/.env`
içindeki yapay zekâ anahtarlarını proje sırrı olarak ayarlar, Edge Function'ları yayına alır.

**Sıra önemli:** yeni uygulama sürümü yeni RPC'leri (`set_task_status`, `skip_tasks`,
`register_push_token`, `report_app_error` …) çağırır. Önce `npm run deploy:backend`, sonra APK.
Şema değiştiyse `npm run db:types` ile tipleri yeniden üret.

Panoda bir kez yapılacak ayar: **Authentication → Providers → Email**. E-posta onayı açıksa
kayıt olurken gelen bağlantıya tıklaman gerekir; kapatırsan doğrudan giriş yaparsın.

> Ücretsiz projeler bir hafta hiç kullanılmazsa duraklatılır; panoyu açmak yeniden başlatır.

## Telefona yükleme

Yayın derlemesi Metro'ya ihtiyaç duymaz; JavaScript paketi APK'nın içindedir.

```fish
cd android
set -x ANDROID_HOME $HOME/Android/Sdk
set -x JAVA_HOME /usr/lib/jvm/java-17-openjdk
set -x EXPO_PUBLIC_SUPABASE_URL https://<proje>.supabase.co
set -x EXPO_PUBLIC_SUPABASE_ANON_KEY <anon key>
./gradlew assembleRelease
```

APK: `android/app/build/outputs/apk/release/app-release.apk`

Kurulum: `adb install -r android/app/build/outputs/apk/release/app-release.apk`
ya da dosyayı telefona kopyalayıp açarak.

Kısayol: `npm run apk` (barındırılan proje, `.env.production`) veya
`npm run apk:local` (yerel sunucu, şifresiz HTTP izniyle).

**Yerel Supabase'e bağlanacaksan iki şey gerekir:**

1. Adres bilgisayarının yerel ağ IP'si olmalı (`ip -4 addr`), `127.0.0.1` değil. Telefon ve
   bilgisayar aynı Wi-Fi ağında olmalı.
2. Android, yayın derlemelerinde şifresiz HTTP'yi engeller. Yalnızca yerel test için:
   ```fish
   set -x TEKRAR_ALLOW_CLEARTEXT 1
   npx expo prebuild --platform android
   ./gradlew assembleRelease
   ```
   Barındırılan Supabase projesi HTTPS olduğu için bu ayara gerek kalmaz; açık bırakma.

> APK, Android'in geliştirme anahtarıyla imzalanır. Kişisel kullanım için yeterlidir;
> mağazaya yükleyecekseniz kendi anahtarınızı üretin
> (`android/app/build.gradle` → `signingConfigs`).

## Kendi kendine çalışan kısımlar

**Haftalık plan pazartesileri kendiliğinden üretilir.** Bulut veritabanındaki cron işi
(`weekly-plan`, pazartesi 05:00 UTC) her profil için `generate-weekly-plan` çağırır. Kurulum
tek seferlik: `configure_weekly_plan_cron(url, service_key)` fonksiyonunu servis anahtarıyla
çağırmak yeterli — anahtar Vault'ta saklanır, cron komutunda görünmez. (Bu iş daha önce pg_net'te
olmayan `extensions.net_http_post`'u çağırdığı için hiç çalışmıyordu; artık `net.http_post`.)
Plan, öğrencinin kendi saat dilimindeki haftaya göre kurulur (`user_today`).

**Haftalık plan yönlendirilebilir, önizlenir ve geri alınır.** Hafta → **Planla ›** (ya da Ayarlar →
Haftalık plan) ekranında bu hafta veya gelecek hafta, tüm hafta ya da tek bir gün için isteğini
yazarsın: "bu hafta diferansiyele ağırlık ver, kimyayı koyma", "cuma hafif olsun, perşembe 3 saatim
var", "fizik vizesine hazırlan", "yeni konu açma", "fizik %50, kimya %20", "en fazla 6 konu".
Model yalnızca bu cümleleri planlayıcı **ayarlarına** çevirir (ders/konu/sınav adları listedeki
kısa referanslarla eşlenir, eşleşmeyen kısım uyarı olarak gösterilir); takvimi yine deterministik
planlayıcı kurar (`generate-weekly-plan/directives.ts`, `planner.ts`).

- **Önizleme:** plan önce yazılmadan gösterilir: neyin anlaşıldığı, derslere kaç dakika gittiği,
  gün gün görevler ve her birinin **neden** seçildiği, hangi eski görevlerin kalkacağı, dokunduğun
  hangi görevlerin kalacağı. **Uygula** dediğinde yazılır. Önizlemeden sonra hafta değiştiyse
  (bir görevi işaretledin, başka plan uyguladın) uygulama reddedilir ve yeniden önizlemen istenir;
  önizleme bir saat geçerlidir.
- **Geri alma:** her uygulanan plan bir çalıştırmadır (`weekly_plan_runs`). Sildiği görevlerin
  anlık görüntüsü saklanır, yazdığı görevler çalıştırmanın kimliğini taşır. **Plan geçmişi**nden
  "Geri al": planın yazdığı ve dokunmadığın görevler kalkar, kaldırdıkları geri gelir; dokunduğun
  görev kalır (eşi geri getirilmez). Aynı günlere sonradan uygulanmış planlar önce geri alınır
  (`revert_weekly_plan_run`). Pazartesi otomatik planı da geri alınabilir.
- **Kalıcı talimat:** "her hafta pazartesileri hafif tut" gibi "her hafta / artık" denenler
  `plan_standing_directives`'e kaydedilir; Pazartesi otomatik planı dahil her plan bunlara uyar,
  o haftaya özel söylenen önüne geçer. Plan ekranından silinir.
- **Neden bu görev?** Planın her görevi gerekçesini (`tasks.plan_reason`) taşır; görev detayında görünür.
- **Üstüne ekle:** plan ekranında "Üstüne ekle" seçilirse (ya da istekte "diğer görevlere dokunma"
  denirse) hiçbir görev kalkmaz; plan günlerin boş kalan kısmına yeni iş ekler (`weekly_plan_runs.mode`).
- **Haftada kalanlar:** önizleme, planın dokunmadığı görevleri de listeler — değerlendirmeden gelenler,
  ödevler, kendi eklediklerin. Planlayıcı bunları görür: günün süresinden düşer, ve açık bir görev
  karşılık geldiği adımı tutar (değerlendirmenin "20 soru"su sınav adımını, "konsept tekrarı" konsept
  adımını), o konuya aynı adım bir daha planlanmaz.

**Henüz işlenmemiş konu planlanmaz.** Bir dersin dönem başlangıcı biliniyorsa (ders sayfası →
**Dönem haftası**: "bu hafta kaçıncı hafta?" sorusuna verilen cevaptan hesaplanır) haftalık plan
o haftadan sonraki konulara dokunmaz; bu hafta işlenen konu da ilk ders gününden önceye konmaz.
Planın notu kaç konunun bu yüzden bekletildiğini söyler. Dönem başlangıcı girilmemiş derste
eski davranış sürer.

**Günlük bütçe ölçülür, varsayılmaz.** Son 6 haftada gerçekten yaptığın iş gün gün ortalanır:
pazartesi 45 dakika, cumartesi 180 dakika gibi. Plan her günü kendi bütçesine göre doldurur.
Hesap bütün planlayıcılarda (uygulama, haftalık plan, değerlendirme) aynı fonksiyondan geçer
(`_shared/domain/capacity.ts → resolveCapacity`), bu yüzden kart ile plan hiçbir zaman ayrışmaz:

- Geçmiş, **ilk çalıştığın günden** başlar; uygulamayı kullanmadan önceki haftalar sıfır sayılmaz.
- Son haftalar eski haftalardan daha ağır basar (haftalık 0,85 azalma).
- Süre tuttuğun görev gerçek dakikasıyla, tutmadığın görev tahminiyle sayılır — aynı saat iki kez
  sayılmaz; alt adımlı ödevin kapsayıcısı ayrıca sayılmaz; tahmini olmayan iş 30 dk sayılır.
- Günler senin saat diliminle hesaplanır (uygulama telefonun saat dilimini profile yazar);
  "pazartesi şunu bitirdim" diye geriye dönük bildirdiğin iş o güne tarihlenir.
- Yeterince görülmemiş gün uydurma bir sayıyı değil, **genel temponu** alır; hiç geçmiş yoksa
  gün **150 dakika** sayılır.
- Ders saati yalnızca tahmini bütçeden (genel tempo ya da varsayılan) düşülür — saatin yarısı
  kadar; öğrenilmiş bir gün zaten derslerinle birlikte yaşadığın gerçek gündür, kendi sayın da
  senindir.
- Ders ne kadar yoğun olursa olsun tahmini gün **en az 60 dakika** — bir konsept + Feynman
  oturumu — tutar (eskiden 30'du ve dört dersli bir hafta içi günü hiçbir oturumu alamıyordu);
  ama bu taban günün kendi bütçesini aşmaz, kapattığın gün kapalı kalır.

Ayarlar'daki **Günlük çalışma kapasiten** kartı her günün sayısını ve nereden geldiğini gösterir
(öğrenildi / senin sayın / genel tempon / varsayılan / kapalı). Bir güne dokunup **Otomatik ·
Elle · Kapalı** seçebilirsin: elle girdiğin dakika (15–600) bütün planlayıcılarda geçerlidir.

**Hafta ortasında yenilenen plan bugünden başlar.** Plan geçmiş günlere iş koymaz: telefon kendi
tarihini gönderir, plan o günden itibaren kurulur. Geçmiş günlerde dokunmadığın plan görevleri
kaldırılır ve konuları bugünden itibaren yeniden planlanır — kaçırdığın iş kaybolmaz, öne gelir.
Pazartesi sabahki otomatik plan için "bugün" zaten pazartesidir.

**Konular izlence sırasıyla ele alınır.** Eşit öncelikteki konulardan hangisinin önce
planlanacağına, hangisinin sınav planında önce geleceğine ve "konu sırasına göre diz" dendiğinde
nasıl dizileceğine konunun izlencedeki yeri karar verir: işlendiği hafta, sonra o haftadaki sırası.
Konu adının alfabetik sırası hiçbir yerde kullanılmaz. (Eskiden eşitlik alfabeyle bozuluyordu:
6. haftanın "Capacitance" konusu, 2. haftanın "Electric charge"ından önce planlanıyordu.)
Defter sekmesi de konuları her dersin içinde izlence sırasıyla gösterir.

**Ara verdiğin günler tek raporla kapanır.** Birkaç gün değerlendirme yazmadıysan Görevler
ekranında bir şerit çıkar. Tek metinde birden çok günü anlatabilirsin ("pazartesi kafesleri
bitirdim, salı hiç çalışamadım, dün Carnot'ta takıldım"); her cümle kendi gününe yazılır ve
tekrar takvimi işin gerçekten yapıldığı güne göre kurulur.

**Tekrar radarı** (Defter → Tekrarlar → Bütün konular): tekrar zamanı gelenler, bu hafta sırada
olanlar, zayıflayanlar ve hiç çalışılmamışlar tek ekranda. Her satır konunun kendi ekranını açar.

**Hatırlatma saati de öğrenilir.** Ayarlar → Hatırlatmalar → "Saati kendi öğrensin" açıkken
uygulama, zamanlayıcıyla ölçülen oturumların bittiği saate bakar ve her gün için ayrı bir
saat seçer (medyan + 1 saat, 17:00–23:00 arasına sıkıştırılmış). Bir günün en az iki ölçümü
yoksa genel ritmin, o da yoksa senin seçtiğin saat kullanılır.

**Bildirimden işaretleme.** Akşam hatırlatmasında iki düğme var: **Bitirdim** o an sırada olan
görevi kapatır, **Değerlendirme yaz** doğrudan değerlendirme ekranını açar. Bildirim günler
önce kurulmuş olabileceği için "Bitirdim" önce görevi sunucudan okur; görev bu arada
kapanmış ya da silinmişse dokunmaz, sana durumu söyler.

## Ana ekran widget'ı (Android)

**Tekrar · Bugün** widget'ı (ana ekranda boş yere basılı tut → Widget'lar → Tekrar): bugünün açık
işleri (gecikenler ve acil olanlar önce), "2/5" ilerlemesi, bugün tekrarı gelen konu sayısı ve
**Değerlendirme** kısayolu. Boyutu değiştirilebilir; yükseldikçe daha çok iş sığar, sığmayanlar
"+3 iş daha" olur.

- **Daireye dokun → görev biter.** Widget hemen işaretler, sunucuya da yazar; bağlantı yoksa geri
  alır ve "İşaretlenemedi" der (görev ana ekranda bitmiş görünüp uygulamada açık kalmaz). Puan
  isteyen işler — tekrar görevi ("Nasıl geçti?") ve karışık set (konu konu puan) — işaretlenmez,
  dokununca uygulamada açılır (dairede `›`).
- **Göreve dokun → görev ekranı**, alt satıra dokun → Defter, düğmeye dokun → değerlendirme.
- **Gece yarısını kendisi geçer.** Uygulama açıkken bugünün ve sonraki iki günün listesi cihaza
  yazılır (bugün bitmeyen iş yarına "gecikti" olarak taşınır); widget her 30 dakikada bir — Android'in
  izin verdiği en sık aralık — kendini yeniden çizer. Üç günden uzun açılmazsa "uygulamayı bir kez
  aç" der, eski listeyi bugünün listesi gibi göstermez.
- Çıkış yapınca widget hesabı unutur. Widget'ın listesi şifresiz saklanır (arka planda uygulama
  olmadan okunabilsin diye); içindekiler zaten ana ekranda görünen şeylerdir.

Yerel modül olduğu için widget **yeni bir APK** ister: `rm -rf android` sonra `npm run apk`.
Kod: `src/features/home-widget` (çizim ve kararlar saf fonksiyonlar, testli),
`src/core/bootstrap/homeWidget.ts` ve giriş dosyası `index.ts` (Android widget'ı çizmek için
uygulamanın JS'ini ekransız başlatır; görev o anda kayıtlı olmalı).

## Ekler: PDF, fotoğraf, link

Görev ekranındaki **Ekler** bölümünden PDF (birden çok), galeriden fotoğraf (birden çok), kamera
fotoğrafı ya da link eklenir. Bir ek her zaman bir **konuya** aittir; eklendiği görev de kaydedilir:

- Görev ekranı yakından uzağa listeler: **bu görevin ekleri**, **grubun ekleri** (öğrenme görevi,
  adımları, kardeş adımlar), **görevin çıktığı dosya** (değerlendirmeyle gönderilen ödev PDF'i)
  ve **konunun diğer ekleri**. Pazartesi derste eklenen slaytlar üç hafta sonraki tekrar görevinde
  de oradadır. Konu ekranında konunun bütün ekleri toplanır; oradan doğrudan konuya da eklenir.
- **Görev silinince ekleri silinmez**, konuda kalır (`task_id` boşalır). Haftalık planın ya da sınav
  planının dokunulmamış işleri değiştirmesi de böyledir: öğrencinin eklediği hiçbir şey otomatik
  temizlikle gitmez. Silme onayı bunu söyler.
- **Açma:** link tarayıcıda (YouTube linki YouTube uygulamasında), PDF telefonun PDF
  görüntüleyicisinde, fotoğraf uygulamanın kendi görüntüleyicisinde açılır (Android'de "galeride aç"
  ile yakınlaştırılır). Bir kez açılan dosya telefonda saklanır; ikinci açış bağlantı istemez.
  `⋯` menüsünde paylaş, yeniden adlandır (linkte adres de), sil var.
- **Link adı** boş bırakılırsa sayfanın kendi adı kullanılır (YouTube için oEmbed); o da yoksa site
  ve yol ("Vikipedi · Gauss yasası").
- **Çevrimdışı:** eklenen dosya önce telefonda bir giden kutusuna kopyalanır, satır hemen görünür
  ("gönderilmeyi bekliyor"), bağlantı gelince yüklenir — uygulama kapanıp açılsa bile. Kimlik
  cihazda üretildiği için yarım kalan yükleme tekrarlanınca çift kayıt oluşmaz.
- **Paylaş → Tekrar (Android):** tarayıcıdan bir sayfa, Drive'dan bir PDF ya da galeriden
  fotoğraflar paylaşılınca Tekrar listede çıkar; açılan ekranda göreve dokunmak yeter. Metnin
  içindeki link ayıklanır. iOS paylaşım eklentisi Apple'da bir App Group kaydı istediği için kapalı.
- Görev kartında ataş simgesi kaç ek olduğunu gösterir.

**Değerlendirmeye eklenen dosyalar kendi yerine gider.** Günlük değerlendirmeye eklediğin PDF ya da
fotoğraf, değerlendirme işlenince ait olduğu göreve (ya da tek bir görev yoksa konuya) kopyalanır;
görev ekranından ayrıca eklemen gerekmez. Nereye gideceğine şöyle karar verilir:

- Dosyadan yeni bir iş çıkarsa (ödev kâğıdı) dosya o yeni görevde durur. "Fizikten ödev verildi, PDF'i
  ekte" dendiğinde cümle ve dosya **tek** ödev olur: başlık dosyadan, teslim günü ve adımlar cümleden.
- "Gauss setini bitirdim, çözümlerim ekte" gibi var olan bir işle gelen dosya o göreve, "Gauss
  slaytlarını ekledim" gibi bir konunun materyali o konuya gider. Model her dosyaya `F1, F2…` diye bir
  tutamaçla bakar; okuyamadığı (taranmış PDF, fazladan görsel) dosyayı adından ve rapordan yerleştirir.
- Model bir dosyayı yerleştirmezse yalnızca tek bir aday varsa ona gider: raporun eklediği tek iş, yoksa
  raporun bahsettiği tek görev, yoksa dokunduğu tek konu. Belirsizse tahmin edilmez; sonuç ekranı dosyanın
  adını söyler ("hangi göreve ait olduğunu anlayamadım").
- Sonuç ekranında her dosya için bir satır çıkar: `"odev4.pdf" "Ödev 4" görevine eklendi.`
- Kopya sıradan bir ektir: yeniden adlandırılır, paylaşılır, silinir, 1 GB'lık alana sayılır (alan doluysa
  kopyalanmaz, söylenir). Aynı konuya ikinci kopya konmaz; bir dosya en çok 3 yere gider. Kopyası olan
  değerlendirme dosyası artık ayrıca "kaynak" olarak listelenmez.
- Değerlendirmeyi **geri almak kopyaları silmez** (öğrencinin eklediği hiçbir şey otomatik temizlikle
  gitmez); geri alma görevi silerse dosya konuda kalır. Değerlendirme kaydı silinince de kopyalar kalır.

Kopyalama işlem (transaction) bittikten sonra yapılır: Edge Function dosyayı `attachments` kovasına
yükler, satırları `file_checkin_attachments` yazar (`attachments.checkin_attachment_id` kaynağı tutar,
tekrar denemede ikinci kopya oluşmaz, satırı yazılamayan yükleme geri silinir). Kod:
`daily-checkin/planner.ts → fileAttachments`, `daily-checkin/repository.ts → fileAttachments`,
`supabase/migrations/20261015000000_checkin_files_and_exam_topics.sql`.

**Sınırlar ve bütünlük:** dosya başına 20 MB, öğrenci başına 1 GB (doluysa yükleme reddedilir;
eski ekleri silmek yer açar), görev başına 30, konu başına 200 ek. Yalnızca PDF, JPEG, PNG, WebP;
linkler yalnızca `http(s)`. Dosyalar özel `attachments` kovasında, öğrencinin kendi klasöründedir.
Bir satır ancak gerçekten yüklenmiş bir dosyayı gösterebilir; boyutu ve türü telefondan değil
depolamadan alınır. Depolama SQL'den silinemediği için silinen satırın yolu `storage_trash`
tablosuna düşer; uygulama öne geldiğinde bunları Storage API ile siler (başka cihazda ya da bir
konu/ders silinirken giden ekler dahil). Çıkış yapınca telefondaki kopyalar silinir.

Yerel modüller (`expo-sharing`, `expo-intent-launcher`) eklendiği için **yeni bir APK** gerekir.
Kod: `src/entities/attachment`, `src/features/attachments`, `src/pages/share-target`,
`supabase/migrations/20261004000000_attachments.sql`.

## Çalışma zamanlayıcısı

Görev ekranında **Çalışma süresi** kartı var: başlat–bitir ile gerçek süre ölçülür, ya da
15/25/45 dakikalık kısayollarla elle girilir. Sayaç sunucuda tutulur (`task_sessions`), yani
uygulamayı kapatsan da çalışır; aynı anda yalnızca bir sayaç açık olabilir, başka bir görevde
başlatırsan öncekini kapatır.

**Alt adımları olan bir görevde** (grup) sayaç, seçtiğin adım için çalışır: kartta "Hangi adım
için?" seçicisi (varsayılan ilk açık adım; "Görevin tamamı" da seçilebilir) ve "Adım adım"
listesindeki ▶ düğmeleri var. Sayaç çalışırken başka bir adım seçersen o ana kadarki süre
öncekine yazılır, sayaç yenisi için devam eder; elle eklenen dakikalar da seçili adıma gider.
Üst çubuktaki sayaç rozeti adımın adını gösterir ve grubun sayfasına götürür.

Ölçülen süre iki yere gider:

- **Kapasite ölçümüne.** Süre tuttuğun günlerde plan artık tahmine değil gerçek dakikaya
  bakar; tutmadığın günlerde tahmin devam eder (ikisi aynı güne birlikte yazılmaz).
- **Tahmin–gerçek karşılaştırmasına.** Görev kartı "Tahmin 25 dk, gerçek 38 dk" der; haftalık
  özet aynı karşılaştırmayı görev türü bazında gösterir.

### Tam ekran (web)

Sayaç açıkken görev kartındaki **Tam ekran** düğmesi (ya da üst çubuktaki açık sayaç
rozetinin ⤢ simgesi; "Tam ekranda başlat" da olur) Focus Timer'ın görünümünü web'e taşır:
lacivert zemin, ızgarada akan neon "lazer yağmuru", ekranı dolduran parlayan rakamlar ve
tahmine göre ilerleme. Ekrana tıklamak hızlı menüyü açar: **Bitir ve kaydet**, **Adım
değiştir** (grup görevinde), **Yalnızca rakamlar**, **Ekran açık kalır** (Wake Lock), **Tam
ekrandan çık**, **Vazgeç**. Esc çıkar,
boşluk menüyü açar, R yalnızca rakamlara geçer. Hareket azaltma tercihi açıksa lazerler
durur. Kod: `web/src/features/task-timer/ui/TimerFullscreen.tsx`, `LaserRain.tsx`.

## Çalışma asistanı (web)

Web'de **Asistan** sayfası (`/assistant`): solda sohbetler, ortada sohbet, sağda **çalışma
tuvali**. Asistan öğrencinin gerçek verisini (dersler, izlence, görevler, kapasite, hata
defteri, SM-2, sınavlar) kısa tutamaçlarla görür (`D1 K4 T12 S1 H3 …`, `-10…+14` gün
takvimi) ve hiçbir şeyi kendisi hesaplamaz ya da yazmaz: her değişiklik önizleme, öneri ya
da geri alınabilir bir "/asistan" değerlendirmesi olarak mevcut planlayıcılardan geçer.

- **Mesaj kutusu:** `@` ders/konu/sınav/görev, `#` ek/hata defteri maddesi, `/` hazır
  sorular (`/vize-plani`, `/eksik-analizi`, `/gecikenleri-dagit`, `/feynman-kontrol`,
  `/calisma-kagidi-uret`, `/gunu-bosalt`); dosya sürükle-bırak / Ctrl+V; altında yetenek
  anahtarları: 📋 durumu gönder, 🔒/⚡ yazma izni, 🌐 web, 📄 dosya & sınav üretici, 🔌 MCP.
- **📋 Durumu gönder:** açıkken dersler, sınavlar, günler, görevler, konular, hata defteri ve
  kalıcı kurallar her adımda modele gider (plan ve gidişat soruları için). Kapalıyken (varsayılan)
  yalnızca andıkların (`@`, `#`), sorunun adını verdiği konular, hafıza ve dosyalar gider: istem
  küçülür, cevap hızlanır; telemetri okumaları veriyi yine kendisi çeker. Seçim sohbet başına
  tarayıcıda hatırlanır; durum gerektiren hazır sorular ve başlangıç kartları anahtarı açar.
- **Sohbet grupları:** soldaki listede sohbetler kendi adını verdiğin gruplarda toplanır;
  her grup (ve tarih bölümleri) açılıp kapanır, katlanmış hali tarayıcıda hatırlanır. Gruba
  sohbetin menüsünden ("Gruba taşı", "Yeni grup…") ya da sürükleyip grubun adına bırakarak
  koyarsın; ⊕ düğmesi birden çok sohbetle yeni grup açar; grup yeniden adlandırılır ya da
  kaldırılır (sohbetler silinmez). `assistant_threads.folder`.
- **Cevap:** canlı araç izi (düşünme süreci), atıf rozetleri (`[K4]`, `[W1]` — üzerine
  gelince özet, tıklayınca ilgili ekran), kartlar: sınav kapsamı seçici, plan farkı
  (+ yeşil / → sarı / − kırmızı; Uygula, Üstüne ekle, Geri al), gidişat grafiği ve
  "+X dk" simülatörü, zayıf konular, iş yükü açığı, değişiklik önerisi, web kaynakları,
  derin araştırma evreleri. Dallanma: soruyu düzenle / başka cevap üret, ◀ 1/2 ▶.
- **Tuval (4 sekme):** Plan & Gidişat · Feynman kontrolcüsü (kapsama, eksik, yanlış; tek
  dokunuşla hata defterine) · Canlı sınav (mini sınav / A B C A B A karışık set; puan
  sunucuda hesaplanır, sınav görevine "/" değerlendirmesi, karışık sete
  `complete_mixed_set` ile işlenir) · Dosyalar (çalışma kâğıdı / formül özeti / deneme /
  araştırma raporu; **Eklere kaydet** PDF'i Türkçe karakterli gömülü yazı tipiyle üretip
  konunun/görevin eklerine koyar; Markdown indir). PDF'teki formüller MathJax ile dizilir
  ve vektör olarak çizilir — kesir, kök, toplam/integral sınırları, matris, `\ce{}` kimya,
  `\text{}` içinde Türkçe; okunamayan formül Unicode metin olarak basılır. MathJax işleve
  tek bir paket olarak gömülüdür: `outside/mathjax/mathjax.bundle.js`, yeniden üretmek için
  `scripts/build-mathjax.sh`.
- **Formül onarımı:** model JSON yazarken `\frac`, `\times`, `\theta` gibi komutların ters
  bölüsünü ikiye katlamayı unutursa `\f`, `\t` JSON kaçışına dönüşür ("rac", "imes" kalır);
  hem sunucu (her yapılandırılmış model cevabında) hem ekran bunları komuta geri çevirir.
  `\( … \)` ve `\[ … \]` de matematik olarak gösterilir (`_shared/domain/math-text.ts`).
- **Hafıza çekmecesi:** kalıcı plan kuralları ve asistanın öğrenme notları — görüntüle,
  düzenle, sil.
- **MCP:** Ayarlar → MCP bağlantıları (https adres, isteğe bağlı token Vault'ta, izinli
  araçlar, Yenile). Streamable HTTP ve eski SSE taşıması desteklenir.
- **Dış dünya güvenliği:** model ya da öğrenciden gelen her adres yerel ağa, özel IP'ye,
  standart dışı porta karşı denetlenir; yönlendirmeler tek tek yeniden denetlenir; web
  sayfası ve MCP çıktısı modele yalnızca veri olarak gider.

Kod: `supabase/functions/assistant-chat` (sunucu, `outside/` dış dünya, `tools/` araçlar),
`supabase/functions/_shared/contracts/assistant.contract.ts`, web'de
`entities/assistant`, `features/assistant-*`, `widgets/assistant-*`, `pages/assistant`.

## Dış yapay zekâ bağlantısı (MCP sunucusu, web)

Tekrar bir **MCP sunucusudur**: Claude (claude.ai ve masaüstü), ChatGPT, Gemini CLI, Claude Code ve Cursor
Tekrar'a bağlanıp çalışma asistanının yapabildiği her şeyi **kendi aboneliğinle** yapar — durumunu okur,
telemetriye bakar, plan önizlemesi ve görev değişikliği yapar (hepsi geri alınabilir), hata defterine yazar,
sınav, çalışma kâğıdı, kart ve Feynman kontrolü hazırlar. Belgeleri ve soruları dış yapay zekâ yazar; Tekrar
konularını denetler, karışık setin A B C A B A sırasını kurar, puanı kendisi hesaplar ve tuvalde açar.

- **Canlı tuval (ikinci ekran):** dış yapay zekânın her araç çağrısı Tekrar'da adıyla bir sohbete yazılır
  (🔌 işaretli). Açık Tekrar sekmesi bunu Supabase Realtime'la anında duyar: değişen ekranlar yenilenir, sağ
  altta ne yaptığı görünür, asistan sayfasında bekleyen sekme kendiliğinden o sohbete geçer. Plan farkı
  kartındaki **Uygula / Üstüne ekle / Geri al** buradan da, yapay zekâya "uygula" diyerek de çalışır; canlı
  sınav tuvalde, animasyonlarıyla çözülür ve sonucu yapay zekâ `get_quiz_result` ile okur.
- **"Dış YZ ile" düğmesi:** her "Asistanla …" / "Asistana sor" düğmesinin yanında. Tek bağlı yapay zekâ varsa
  doğrudan açılır (Claude ve ChatGPT yeni sekmede soruyla; terminaldekiler için komut panoya), birden çoksa
  seçim penceresi gelir. Soru ve etiketli satırlar 6 harflik bir kodla bekler ("Tekrar devri K7M2QX"); yapay
  zekâ `open_handoff` ile açar.
- **Giriş:** anahtar kopyalamak yok. Yapay zekâ Supabase Auth'un OAuth 2.1 sunucusuna kendini kaydeder, sen
  `/oauth/consent` sayfasında izin verirsin; her istek senin oturum anahtarınla gelir, RLS ve bütün kurallar
  aynen geçerli. **Ayarlar → Dış yapay zekâ bağlantıları** bağlananları listeler: yeniden adlandır, yazma
  iznini kapat (salt okunur), bağlantıyı kes.

**Bir kez yapılacak kurulum (barındırılan proje):**

```fish
npm run deploy:backend        # migration'lar + mcp-server fonksiyonu
# İsteğe bağlı: araç sonuçlarında canlı tuval bağlantısı
npx supabase secrets set TEKRAR_WEB_URL=https://<web adresin>
```

`deploy:backend` CLI 2.x (package.json) ile de 3.x ile de çalışır: kök `node_modules` kurulu değilken `npx`
en yenisini indirir ve 3.0'dan beri `db push` `--remote` verilmezse yerel veritabanına bağlanır; betik sürüme
göre `--linked` ya da `--remote` geçer. Hesapta birden çok proje olduğundan her komuta bağlı projeyi
(`supabase/.temp/project-ref`, şu an Tekrar-Proje) açıkça verir, CLI hangi proje diye sormaz; başka bir proje
için `SUPABASE_PROJECT_REF=<ref>` (yalnız CLI 3.x). 3.x'te canlı projeyi değiştiren komutlar etkileşimsiz
kabukta onay ister: `SUPABASE_YES=true npm run deploy:backend`.

Supabase panelinde: **Authentication → OAuth Server** → "Enable OAuth 2.1 server", **Authorization Path**
`/oauth/consent`, **dynamic client registration** açık. **Authentication → URL Configuration → Site URL** web
uygulamasının adresi olmalı (onay sayfası oradadır). Sonra yapay zekâya şu adresi ekle (Ayarlar'daki kartta
kopyalanır ve her istemci için adımlar yazılıdır):

```
https://<proje>.supabase.co/functions/v1/mcp-server
```

Kod: `supabase/functions/mcp-server` (protokol, giriş, araçlar, canlı tuval), şema
`20261103000000_mcp_server.sql`, ortak kurallar `_shared/domain/outside-ai.ts`, web'de `entities/outside-ai`,
`features/outside-ai-connections`, `widgets/outside-ai-live`, `pages/oauth-consent`.

## Dersler (web)

`/courses` her dersi, `/courses/:id` bir dersin konularını izlence sırasıyla (hafta hafta,
döngüye al/çıkar, "zor soru" anahtarı), sınavlarını (elle ekle, tarihini değiştir, sil —
eklerken haftalar seçilirse konular da bağlanır) ve çalışma süresini gösterir. Konu, sınav,
Gidişat ve Ayarlar ekranlarından derse bağlantı var; konu ve sınav ekranlarında
**Asistana sor** düğmesi soruyu hazır yazıp asistanı açar.

## Dosyalar (web)

`/files` (kenar çubuğunda **Dosyalar**) öğrencinin bütün PDF, fotoğraf ve linklerini tek yerde
toplar — görevlere ve konulara eklenenler, değerlendirmeden kaydedilenler, asistanın yazdığı
belgeler dahil.

- **Düzen:** üstte son eklenenler; sonra yaklaşan sınavlar (sınavın konularındaki ve dersin
  genelindeki her şey tek klasörde) ve klasörler: her ders bir klasör, içinde konular; ayrıca
  Yıldızlı, Asistanın hazırladıkları ve Genel (derse bağlı olmayan). Bir klasörün listesi
  altındaki her şeyi gösterir: "Fizik'in bütün sınavları" tek filtre uzaklıkta. Klasör, arama,
  filtre ve sıralama adreste durur (geri tuşu ve paylaşılan link aynı yere açılır).
- **Türler:** Ders notu, Sınav, Ödev ve soru, Çözüm, Özet, Kaynak, Diğer. Yüklerken addan
  tahmin edilir ("Vize 2023 çözümleri" → Sınav); veritabanı da aynı kuralla tahmin eder
  (`guess_attachment_category`), değiştirilebilir.
- **Filtre ve sıralama:** tür (PDF/Görsel/Link), ders, kategori, yıldızlı; tarih, ad, boyut,
  türe ve derse göre sıralama; liste ya da kutu görünümü.
- **Arama:** ad, ders, konu, görev — ve PDF'lerin içinde geçen sözler (taranmışlarda el yazısı
  da). Türkçe harfler ve büyük/küçük harf fark etmez (`search_files`, `fold_tr`).
- **Önizleme ve indirme:** PDF ve görsel sayfadan çıkmadan; "Okunan metin" sekmesi asistanın
  dosyadan ne okuduğunu gösterir. Toplu seçimle yıldızla, türünü değiştir, taşı, indir, sil.
- **Asistanla çalış:** bir dosya (ya da seçilenler) için Özetlet / Mini sınav hazırlat /
  Formül kağıdı çıkart / Soru sor; asistan dosyayla birlikte açılır. Sohbet kutusunda
  📁 **Dosyalarımdan ekle** ve `#` ile de dosya eklenir; asistan işaretlenen dosyanın metnini
  okur (bir soruda en çok 4 dosya).
- **El yazısı yok:** PDF yüklerken (ya da sonradan menüden, görev ekranında, sohbete
  bırakırken) işaretlenir. İşaretli PDF asistana yalnızca basılı metniyle gider — model
  çağrısı yok. İşaretsiz PDF ve kütüphane fotoğrafı asistana ilk verildiğinde bir görme
  modeliyle **bir kez** taranır (el yazısı, formül, şekil); döküm dosyanın parmak iziyle
  (`file_texts`, SHA-256) saklanır ve sonraki her soruda, aynı dosyanın kopyalarında ve
  aramada tekrar kullanılır. Basılı metni hiç olmayan (taranmış) PDF işaretli olsa da
  taranır. Uzun PDF'ler 8 sayfalık parçalar hâlinde okunur; ilk 32 sayfadan sonrası basılı
  metinden gelir. Bir cevapta en çok 2 dosya taranır; Dosyalar sayfasındaki **Şimdi tara**
  önceden taratır.

Sunucu: `supabase/functions/file-text` (`index`: PDF metin katmanı, ücretsiz; `scan`: görme
modeliyle döküm), ortak okuma mantığı `_shared/files/file-text.ts`, şema
`20261018000000_file_library.sql` (ders düzeyi/genel dosya, kategori, yıldız, el yazısı,
`file_texts`, `file_library()`, `search_files()`). Web: `entities/attachment` (kütüphane
alanı, önizleme, seçici), `features/file-library`, `pages/files`.

## Focus Timer bağlantısı (Android, birden fazla cihaz)

Ayrı bir Android uygulaması olan Focus Timer'da (`com.deepwork.focustimer`) başlamadan önce
ders ve istersen konu seçilir. Her odak süresi Tekrar'a gelir:

- **Ders ekranı** → "Çalışma süresi": toplam, bu hafta ve konu konu dağılım. Konu seçilmeden
  çalışılan süre "Konu seçilmeden" satırında durur.
- **Konu ekranı** → "Çalışma süresi" satırı.
- **Haftalık özet** → "Derslere göre süre" kartı; Focus Timer dakikaları ölçülen süreye de
  katılır.

Focus Timer'da **görev** de seçilebilir: "THIS WEEK" sekmesi haftanın bütün açık işlerini
(gecikenler, bugün, haftanın kalan günleri, gelecek hafta, sonrası) listeler; "COURSES"
sekmesinde ders → konu → o konunun açık görevleri. Grup görevin kendisi değil adımları
listelenir — iş adımlarda, kabı da saymak aynı saati iki kez yazardı. Görev ekranındaki
**"Focus Timer'da çalış"** düğmesi Timer'ı o görev seçili olarak açar.

Görev seçilmiş süre o görevin ölçülmüş süresidir: görev kartında görünür, **kapasite
ölçümüne ve tahmin–gerçek karşılaştırmasına girer** (istemcide `task-session` deposu,
sunucuda planlayıcı ve değerlendirme `task_sessions` ile `focus_sessions.task_id`'yi birlikte
okur). Görevsiz Focus Timer süresi ders/konu düzeyinde kalır ve bu hesaplara girmez. Kayıt
her durumda `focus_sessions`'ta tutulur; görev seçiliyse sunucu dersi ve konuyu görevden alır.

Görev ekranındaki **Çalışma süresi** kartı iki saati birlikte gösterir: toplam, tahmine göre
ilerleme (açık görevde "kaldı/aştı", bitmişte "tahmin tuttu mu"), oturum listesi (kaynağıyla,
silinebilir), çalışan sayaç için "Bitir ve kaydet" / "Vazgeç", hızlı ya da istenen dakikada elle
ekleme; grup görevde adım adım süre.

**Bağlama:** Focus Timer en fazla 5 cihazda birden bağlı olabilir; Ayarlar → Focus Timer
cihazları son eşitleme zamanıyla listeler, her birinin kendi "Kaldır"ı vardır. İki yol var:

- **Bu telefonda** (Android): "Bu telefondaki Focus Timer'ı bağla". Veritabanı rastgele bir
  anahtar üretir (yalnızca SHA-256'sı saklanır), Tekrar onu açık (explicit) bir intent'le
  doğrudan Focus Timer'ın onay ekranına verir; Focus Timer da yalnızca `com.tekrar.app`
  paketinden gelen isteği kabul eder.
- **Başka bir cihazda** (orada Tekrar kurulu olmak zorunda değil): "Başka bir cihaz için kod
  al" 8 karakterlik bir kod gösterir (Crockford base32, 10 dakika, tek kullanım, yalnızca
  hash'i saklanır). Timer'da DATA → TEKRAR → CONNECT WITH CODE'a yazılır; `focus-timer`
  fonksiyonunun `claim` işlemi kodu o cihaza ait bir anahtarla değiştirir. Tahmin denemeleri
  çağıran başına (15 dakikada 10) ve toplamda (15 dakikada 100 başarısız) sınırlıdır. Timer
  kodun gideceği adresi build sırasında `local.properties`'ten (`tekrar.endpoint`,
  `tekrar.apiKey`) ya da ortam değişkenlerinden okur.

Anahtar yalnızca `focus-timer` Edge Function'ını çağırabilir: ders–konu adlarını okur, çalışma
süresi yazar. Bu fonksiyon Supabase oturumu beklemez (`verify_jwt = false`), `x-timer-token`
başlığındaki anahtarı kendisi doğrular. Timer her istekte kendi kurulum kimliğini ve cihaz adını
gönderir: bir cihazı yeniden bağlamak, yeni anahtar ilk kez kullanıldığında yalnızca **o
cihazın** eski anahtarını geçersiz kılar, diğer cihazlar çalışmaya devam eder. Kimlik
göndermeyen eski timer sürümleri eskisi gibi davranır (yalnızca kimliksiz eski bağlantıların
yerine geçer). Her cihazın süreleri ayrı gelir ve Tekrar'da toplanır; timer'ın kendi
istatistikleri ise cihaz başınadır.

Focus Timer çevrimdışı çalışmaya devam eder: süreler önce telefona yazılır, internet olunca
toplu gönderilir. Her sürenin telefondaki kimliği (`client_id`) olduğu için tekrar gönderim
çift sayılmaz; telefonda düzeltilen ya da silinen süre Tekrar'da da düzelir/silinir. 4 saati
aşan süre (açık unutulmuş kronometre) kullanıcı onaylayana kadar gönderilmez.

## Sınav modu

Yaklaşan sınava dokununca (Görevler ekranındaki sınav kartı ya da ders sayfasındaki sınav
satırı) sınav ekranı açılır:

- **Kapsadığı konular**: sınavın hangi konuları kapsadığı. Hazırlık durumu, sınav planı, karışık set
  ve haftalık plandaki sınav önceliği bu listeden çıkar; konusu olmayan sınav hiçbir şey planlamaz.
  **Konuları seç / Düzenle** dersin konularını haftalarına göre listeler: konuya dokunmak onu, hafta
  başlığına dokunmak o haftanın bütün konularını seçer ya da bırakır; **Tümünü seç** döngüdeki bütün
  konuları alır. Kaydet listeyi bütünüyle değiştirir (`set_exam_topics`; yalnızca sınavın kendi
  dersinin konuları). Sınav elle eklenirken **İlk hafta / Son hafta** girilirse o haftaların konuları
  hemen bağlanır (boş uç dersin başına ya da sonuna uzanır: "son hafta 5" = 1–5, "ilk hafta 6" =
  6'dan sona). Ders sayfasındaki sınav satırı kaç konu bağlı olduğunu, hiç yoksa "konu seçilmedi"
  uyarısını gösterir. Değerlendirmede "vize ilk beş haftayı kapsıyor" demek de aynı listeyi yazar.
- **Konu hazırlığı**: sınava bağlı her konu için zayıf/orta/sağlam etiketi. Sıralama; biten
  çalışma adımları, kolaylık katsayısı, son başarısızlıklar ve tekrar tarihine göre hesaplanır.
- **Kalan günlerin planı**: sınava 7 günden az kaldıysa gün gün ne yapılacağı. Yarım kalan
  döngü sırayla tamamlanır (konsept → Feynman → sınav), döngüsü bitmiş sağlam konuya yalnızca
  hatırlama turu düşer. Sınav günü çalışma günü sayılmaz, sınavdan önceki akşam kısa tutulur.
  **Planı görevlere ekle** dediğinde bu adımlar gerçek göreve dönüşür; planı yeniden
  oluşturursan dokunulmamış eski sprint görevleri silinir, başladıkların korunur. Kapattığın
  günlere (ve arifeye ağır iş) konmaz.
- **Karışık tekrar seti**: sınava **4 ve 2 gün kala** (o gün dolu ya da kapalıysa bir gün öncesi
  ya da sonrası; arifeye asla) birkaç konunun sorularını tek oturumda, **karışık sırayla** çözdüren
  bir görev. Sınav da konuları sırayla sormaz; her soruda önce "bu hangi konu, hangi yöntem?" diye
  düşünmek, konu konu çalışmanın hiç çalıştırmadığı beceridir.
  - Sete yalnızca döngüsü o güne kadar bitmiş konular girer (en az 2, en çok 4); iki set varsa
    ikincisi önce henüz sette olmamış konuları alır.
  - Soru sayısı günün kalan yerine göre 6–12; her konuya en az 2 soru, gerisi zayıflığa göre
    (zayıf 3, orta 2, sağlam 1 pay). En zayıf konu **A** olur.
  - Sıra her konunun sorularını oturuma eşit yayar ve aynı konuyu art arda vermez
    ("Sıra: A B C A B A C B A C B A"); her konunun adımı kendi soru numaralarını yazar.
  - Set, Görevler'de tek kart; altında her konu bir adım. Kartın kutusuna basınca **"Set nasıl
    geçti?"** açılır: her konu için kaç doğru yaptığını seçersin. Her konunun isabeti kendi
    tekrar takvimine yazılır — **%60'ın altı o konuyu sıfırlar, yarın yeniden gelir**; set yine
    de bitmiş sayılır. Yanlış girdiysen görev ekranından **Puanları düzelt**. Çevrimdışıyken de
    çalışır.
  - Değerlendirmede "vize için plan çıkar" dediğinde de aynı setler kurulur. Plan yenilenirken
    set bütün olarak gider ya da kalır: bir konusuna başladığın set bölünmez.
- **Sınav nasıl geçti?**: sınav geçtikten sonra tek soru + zorlandığın konuları işaretleme.
  Cevap, sınavın kapsadığı konuların tekrar takvimine SM-2 ile yazılır: kötü geçtiyse konular
  başa döner, iyi geçtiyse aralık uzar, işaretlediğin konu sınav iyi geçse de tekrara döner.
  Kalan sprint görevleri kapatılır.

## Haftalık özet

Hafta ekranındaki **Haftalık özet ›** bağlantısı (ya da pazar akşamı bildirimi) haftayı
özetler: biten/takılan görev sayısı, gün gün çalışma süresi, etiket dağılımı, tahmin–gerçek
sapması, zorlandığın konular ve gelecek haftanın tekrarları. Başlıktaki cümle sayıların
söylediğini söyler — düşük tamamlanmada nedenini de (az değerlendirme mi, fazla plan mı)
ayırır. Önceki haftalara da bakabilirsin.

## Ödevin günlere bölünmesi

Pazartesi teslimli bir ödev pazartesinin işi değil, hafta sonunun işidir. Uygulama ödevi
kendiliğinden günlere böler ve payı **o günün boşluğundan** hesaplar: günlük kapasiten 100 dakika
ama o gün 80 dakikalık concept/Feynman görevin varsa ödeve 20 dakika kalır, kalanı diğer günlere
yayılır. Dağıtım boşlukla orantılıdır (boş gün daha çok pay alır), 5 dakikaya yuvarlanır ve
çeyrek saatin altına düşen dilimler başka güne aktarılır — 6 dakikalık bir oturum kimseye
yaramaz.

Görev kartında bugünkü pay yazar: *"Bugün ~4 soru · 20 dk."* Payı olmayan gün o ödev listede
çıkmaz.

**Dağılımı elle ayarlayabilirsin.** Ödevin detayında gün gün bir tablo var: bir güne kendi
rakamını yazarsan o gün sabitlenir ve kalan iş diğer günlere yeniden dağılır; **0** yazmak o günü
kapatır; "Hepsi otomatik" her şeyi geri alır. Elle girdiğin gün kapasiteni aşsa bile uygulanır —
orada senin bilgin uygulamanınkinden iyidir. Teslim uyarısı da artık katlanabiliyor ve "bugün
için kapat" ile o günlüğüne susturulabiliyor. Pencere teslimden 7 gün önce açılır; kendin daha erken başlamak istersen görev
düzenlemede **Başlama günü** alanı var ("Bugünden başla" / "Otomatik").

Bu hesap iki yerde birden kullanılır: hem Görevler ekranındaki pay, hem de haftalık planlayıcının
bütçesi. Planlayıcı önce ödevlere yer ayırır, döngü adımlarını kalan boşluğa koyar — yani plan
ödevin üstüne iş yığmaz. Kapasite yetmiyorsa Görevler ekranının üstünde uyarı çıkar:
*"29 Eyl teslimli 'Fizik ödevi' için 4 sa 10 dk iş var; o güne kadar boş kapasiten 2 sa 30 dk.
1 sa 40 dk açık."*

Ödevler artık dördüncü bir etiket altında toplanıyor: **Concepts / Sınav / Feynman / Ödev**.
Etiket görevin türünden değil kaynağından gelir (rapordan ya da dosyadan gelen iş), bu yüzden
düzenleme ekranındaki etiket seçimi yine üç seçenektir.

## Doğru/yanlış takibi

"10 soru çözdüm" ile "10 soruda 6 doğru" aynı şey değil. Değerlendirmede doğru sayısını
söylediğinde bu `tasks.correct_count` olarak saklanır ve **tekrar aralığını güven puanı yerine
isabet belirler**: %90 üstü tam puan, %60 altı başarısız sayılır ve konu takvimde öne çekilir —
görev "tamamlandı" görünse bile. Görev kartında ilerleme etiketi "6/10 doğru" olur.

## Biriken işler

Planı aksatan bir hafta, listeyi borç yığınına çevirir — bu tür uygulamaları öldüren şey de
budur. Görevler ekranındaki **"N geciken ›"** sayısı artık tıklanabilir: 3 günden eski açık
işler tek ekranda toplanır ve iki dürüst cevaptan birini verirsin — **önümüzdeki 7 güne dağıt**
(en eski iş en erken boş güne, kapasiteye göre) ya da **kapat**. Hiçbir güne sığmayan iş zorla
yerleştirilmez, "şu kadar dakikalık iş sığmadı" diye söylenir.

## Gidişat

**Defter → Gidişat** (ve haftalık özetin sonundaki düğme) her ders için tek soruya cevap verir:
*bu hızla sınava yetişir miyim?* Ekranda ders başına kapsama (kaç konunun döngüsü bitti),
isabet oranı, sıradaki sınav ve kapsamdaki konuların kaçının hazır olduğu görünür; altında da
hüküm cümlesi:

> Vize 1 · 19 gün sonra: 7 konu kaldı, bu hızla yetişmez (şu anki hızın haftada 1.3, gereken 2.6).

Hız son üç haftanın ölçümüdür — en az iki biten konu yoksa **uydurulmaz**, "yeterli geçmiş yok"
denir. Geride olan ders listenin başına çıkar.

## Tekrar döngüsü

Bir konunun aralıklı tekrar takvimi (SM-2) artık yalnızca değerlendirmeyle değil, **uygulamada
görevi bitirdiğinde** de ilerler (`set_task_status`). Tiki geri alırsan o tekrar da geri alınır.
Kurallar uygulamada ve değerlendirmede aynıdır (`scheduleReview` / `apply_topic_review`):

- Bir konu günde **bir kez** sayılır; aynı gün akşamki rapor öğleden sonraki tiki ikinci kez saymaz.
  Başarısızlık ise her zaman sayılır.
- Vadesinden **önce** yapılan çalışma aralığı uzatmaz, saati yeniden başlatır.
- Takılırsan (ya da 1 puan verirsen) konu ertesi gün geri gelir.

Tekrar günü gelen konu kendiliğinden **Görevler** ekranına düşer: döngüsü bitmiş konuya Feynman
sayfası, ertesi gün sınav; yarım kalmış konuya döngünün sıradaki adımı. Her takvim tarihi için
bir kez üretilir, günün kalan bütçesi gözetilir, kapalı güne konmaz. Haftalık plan da tekrarı
vadesinden önceki bir güne koymaz.

Tekrar görevini bitirirken **"Nasıl geçti?"** diye 1–5 sorulur; bu puan konunun son güven
puanıdır. Ayarlar → Hatırlatmalar → **Tekrar zamanı** açıksa tekrar günü bildirim gelir:

- Derlemede EAS proje kimliği varsa (`EAS_PROJECT_ID`, aşağıya bak) ve bildirim izni verildiyse
  hatırlatma **sunucudan push** olarak gelir: saatlik `review-reminders` cron işi
  (`send_review_reminders`) her öğrencinin kendi saatinde, o gün vadesi gelen konuları — en zayıfı
  önce — tek bildirimde yollar. Uygulama haftalarca açılmasa da gelir. Bildirime dokunmak
  Defter'i açar. Çıkış yapınca cihazın kaydı silinir.
- Push yoksa (emülatör, kimliksiz derleme, çevrimdışı) hatırlatmalar eskisi gibi cihazda kurulur.

Push kurulumu tek seferlik:

1. `npx eas-cli@latest init` → verdiği proje kimliğini `.env.production`'a `EAS_PROJECT_ID=...`
   olarak yaz (`app.config.ts` bunu `extra.eas.projectId`'ye koyar).
2. Android FCM ile teslim eder: Firebase konsolunda `com.tekrar.app` için bir Android uygulaması
   ekle, `google-services.json`'u proje köküne koy (git'e girmez) ve `.env.production`'a
   `GOOGLE_SERVICES_JSON=./google-services.json` yaz. Ardından aynı Firebase projesinin servis
   hesabı anahtarını Expo'ya ver: `npx eas-cli@latest credentials` → Android → FCM V1.
3. İsteğe bağlı: Expo hesabında "Enhanced push security" açıksa erişim jetonunu Vault'a koy:
   `select vault.create_secret('<token>', 'expo_access_token');`

Bu adımlardan biri eksikse uygulama sessizce yerel hatırlatmalarda kalır; hiçbir şey kırılmaz.

Her sayılan tekrar `topic_review_events` tablosuna yazılır (gün, kaynak, kalite, güven, isabet,
aralığın önceki ve sonraki hali). Bir konuya dokunduğunda **konu ekranı** açılır: sıradaki tekrar,
son çalışma, son güven puanı, son isabet, aralık / başarılı tekrar / kolaylık, bütün tekrar
geçmişi, takıldığın yerler ve konunun görevleri. Görev olmadan çalıştıysan **Bugün tekrar
ettim** ile kaydedersin. Değerlendirme sonucu da hangi konunun hangi güne yazıldığını söyler.

## Defter sekmesi

Alt sekmelerden biri **Defter**, iki bölümlü:

- **Tekrarlar**: geciken / bugün / bu hafta sayıları; konular gün gün, her birinde son çalışma,
  son güven, isabet ve aralığın ne kadarının geçtiği. Bildirimler kapalıysa açmayı önerir.
- **Takıldığım yerler**: ders › konu olarak gruplanmış hata defteri. Açık / çözülen / hepsi
  filtresi, arama ve ders çipleri; her maddede kayıt günü, nereden geldiği ve hangi görevde
  takıldığın. **✓ Çözdüm** bildirimdeki **Geri al** ile geri alınır, çözülen madde **Geri aç**
  ile yeniden açılır; basılı tutunca düzenleme ve silme. Bir konuya elle madde eklenebilir.
  Hepsi anında görünür ve çevrimdışıyken de çalışır (bkz. Çevrimdışı davranış).

**Dersler** artık alt sekmede değil — dönemde birkaç kez gerektiği için **Ayarlar → Dersler ve
izlence** altında. Ders ekleme, izlence yükleme, ders programı ve tekrar radarı oradan açılır.

## Hata defteri

Değerlendirmede takıldığın yeri söylediğinde bu artık bir görev notuna gömülüp kaybolmuyor:
`topic_mistakes` tablosuna yazılıyor ve o konunun bir görevini açtığında **"Geçen sefer
takıldığın yerler"** başlığıyla karşına çıkıyor.

Takılıp **sonra çözdüğün** şeyler de yazılır ama **çözülmüş** olarak: "molde takıldım ama
kitaba bakınca çözdüm" dediğinde tekrar aralığın düşmez, telafi görevi doğmaz, madde de
"geçen sefer takıldığın yerler" listesinde çıkmaz — yalnızca defterin geçmişinde durur.

Kayıt iki parçalı: kısa bir **etiket** (gruplama için, "Mol hesapları") ve **senin kendi cümlen**
(okunacak olan). "Molde hesaplamalarda takıldım; birim çevirirken paydayı ters alıyorum" dersen
defterde aynen bu yazar — etikete sıkıştırılmaz. Aynı etiket altında farklı bir ayrıntı yeni bir
madde olur, birebir aynı cümle ikinci kez yazılmaz. Takıldığın yer ayrıca üretilen telafi
görevinin yönergesine de geçer ("Kendi notun: …"). Sınav modunda
da konu satırının altında en çok iki madde görünür. "Çözüldü" dediğinde madde kalır ama
gösterilmez. Aynı madde ikinci kez yazılmaz, konu başına en çok üç madde tutulur, ve
değerlendirmeyi geri alırsan o değerlendirmenin yazdığı maddeler de silinir.

## Grup görevler (alt adımlar)

Bir ödev çoğu zaman tek isim taşıyan üç iştir: 1-8 arası sorular, grafik, rapor. Bunlar tek kart
olarak görünür, adımlar kartın içinde tek tek işaretlenir. Ana görevin durumu kendi başına
değişmez — **adımlarından hesaplanır** (hepsi bitti → tamamlandı, biri geri alındı → devam
ediyor); bu veritabanı tetikleyicisiyle yürür, yani kim yazarsa yazsın tutarlı kalır.

Alt adımlar **her göreve açık değildir**. Yalnızca şu yollardan doğar: değerlendirmede bildirdiğin
**ödevler** ("üç bölümü var: …"), **açık istek** ("fizik ödevini üç adıma böl"), haftalık planın
**öğrenme kartı** (konsept + Feynman) ve sınav planının **karışık tekrar seti** (konu başına bir
adım; bunlar düzenlenmez, set bitirilirken puanlanır). Tekrar döngüsü ve telafi görevleri alt adım
üretmez. Tek seviye: alt adımın alt adımı olmaz, veritabanı buna izin vermez.

Alt adımı olan bir ödevde günlere bölme **adımlar üzerinden** yürür: her adım kendi gününü alır,
ana görev yalnızca kapsayıcıdır.

## Değerlendirmede silme ve değiştirme

Günlük değerlendirme yalnızca "şunu yaptım" demek için değil; planı düzeltmek için de kullanılır:

- **Silme**: "Statik dersinde hiçbir şey işlenmedi, ilk haftanın görevlerini sil". Model, kapsamı
  belirtildiği gibi uygular — ikinci haftanın görevlerine dokunmaz. Hiç dokunulmamış görev
  gerçekten silinir (tam bir anlık görüntüsü geri alma için saklanır); ilerleme, not ya da
  ölçülmüş süre taşıyan görev silinmez, yalnızca **kenara alınır** (atlandı). Yaptığını bildirdiğin
  bir görev aynı raporda silinmez.
- **Yerine koyma**: "İngilizce ödevi bu haftaki 3 görevi karşılar" ya da "ödevler soru çözme
  kısmını karşılıyor" dediğinde o görevler kaldırılır ve yerine ödev görevi geçer. Rapordan gelen
  ödev, haftalık planda hocanın materyali gibi sayılır: o konuda ayrıca otomasyon sınavı
  planlanmaz.
- **Günü boşaltma**: "Pazar gününü boşalt, o gün hiçbir şey yapamam, o günün görevlerini bugünden
  başlayarak dağıt". O günün açık işleri **silinmez, taşınır**: hangi güne gideceklerini kod
  hesaplar — senin öğrenilmiş günlük kapasiten, o günlerde zaten duran iş ve teslim tarihleri
  gözetilir. Teslim tarihli bir ödev asla teslimden sonraya atılmaz; yer varsa öne çekilir.
  Hiçbir yere sığmıyorsa en boş güne konur: kapattığın günde iş bırakmak en kötü seçenek.
  "Pazarları hiç çalışamıyorum" gibi tekrar eden bir cümle o günü **tamamen kapatır** — profilde
  saklanır, haftalık plan ve ödev bölüşümü o güne bir daha iş koymaz. Aynı şey Ayarlar →
  *Günlük çalışma kapasiten* kartında güne dokunarak da yapılır.
- **Tek görevi erteleme**: "Fizik ödevini pazartesiye al" o görevi o güne taşır; ne yapılmış
  sayılır ne de silinir.
- **Metinden ödev**: "4 dersten 4 ödev var, İngilizce yarın gece 12'ye kadar, diğerleri pazartesi"
  cümlesi dört göreve ve iki ayrı teslim tarihine dönüşür. Tarihi model değil kod hesaplar: model
  yalnızca "rapor gününden kaç gün sonra" der, onu da saymaz — istemdeki takvim tablosundan bakar
  (aşağıda). "15 Kasım'a kadar" gibi tablonun dışındaki bir tarihi olduğu gibi yazar, kod doğrular.

Değerlendirme ekranındaki görev listesi bu yüzden iki hafta ileriyi kapsar: "bu haftaki görevleri
sil" diyebilmen için o görevlerin modele gösterilmiş olması gerekir. Liste yüz görevle sınırlıdır ve
sınır dolduğunda **seçilir, kesilmez**: önce raporda adı geçen görevler, sonra rapor gününe yakın
açık işler, sonra yakın zamanda bitenler (düzeltme onlara gelir), en son pencerenin geri kalanı.
Eskiden en eski seksen görev alınıyordu; dolu bir haftada bu, iki haftalık bitmiş işin gelecek
haftanın görevlerini listeden itmesi demekti.

## Meşgul günün cümleleri

Yoğun bir öğrenci uzun rapor yazmaz; tek cümleyle bütün bir günü, bir dersi ya da haftanın şeklini
değiştirmek ister. Bunların hepsinde model yalnızca **hangi gün, hangi ders, ne kadar** olduğunu
söyler; hangi görevin nereye gittiğini kod, senin kapasitene ve çalışma döngüsüne göre hesaplar.

| Cümle | Ne olur |
|---|---|
| "Bugünkü her şeyi bitirdim" / "dünkü görevlerin hepsini yaptım" | O günün açık görevleri tamamlanır. Model görevleri tek tek saymaz; kod listeden okur. Öğrenme kartı adımlarından kapanır. |
| "Gauss hariç hepsini bitirdim" / "fizikteki her şeyi bitirdim" | Aynısı, istisna ya da dersle daraltılmış. Ayrıca anılan görev ("ama Carnot'ta 3 yanlışım vardı") kendi sonucunu alır. |
| "Bugün hiç çalışamadım" | O günün işleri **kopyalanmaz, taşınır**: sonraki günlere, kapasiteye ve teslim tarihlerine göre. |
| "Yarın sadece 1 saatim var" | Yarın 60 dakikayı tutar; sığmayan iş taşınır. Önce döngünün sonu gider (sınav, sayfadan önce), o gün teslimi olan ödev hiç gitmez. |
| "Önümüzdeki 3 gün yoğunum, hafiflet" | Sayı söylenmediği için model uydurmaz: her gün, o haftagününün öğrenilmiş kapasitesinin yarısını alır. |
| "Cumadan pazartesiye kadar yokum" / "3 gün hastayım" | Aralığın her günü boşaltılır, işler dağıtılır. |
| "Pazarları artık çalışabiliyorum" | Kalıcı olarak kapattığın gün yeniden açılır (profilde); geri alma eski hâline döndürür. |
| "Bu hafta kimyayı dondur" / "vize bitene kadar statiği ertele" | O dersin aralıktaki işi aralığın hemen sonrasına gider. Teslimi aralığın içinde olan ödev yerinde kalır ve bu söylenir. |
| "Yarın sadece fiziğe çalışacağım" / "bu hafta yalnızca vizelere odaklanacağım" | Tersi: diğer derslerin işi o günlerden çıkar. |
| "Yarın 20 türev sorusu çözeceğim" | Kendi planladığın iş: görev olur ama **ödev sayılmaz** (etiketi ödev değil, teslim koruması yok). |
| "Vize 5 Aralık'a ertelendi" | Takvim tarihi olduğu gibi yazılır; model altmış küsur günü kendisi saymaz. |
| "Yarın ne var?", "bu hafta ne kadar işim var?", "hangi ödevlerin teslimi yakın?", "vizeye kaç gün var?", "nerelerde zayıfım?", "geride kalan işim var mı?" | Cevabı model değil uygulama yazar — ve bu raporun yaptığı değişikliklerden **sonraki** plana bakarak: "pazarı boşalt, yarın ne var?" taşınmış işleri de sayar. |
| "Plan dışı 15 türev sorusu çözdüm, 12 doğru" | O gün **bitmiş** bir görev olur ("Ek çalışma: Türev — 15 soru"): kapasite ölçümüne ve haftalık özete girer, isabeti konunun tekrar takvimine yazılır, düşükse hata defterine not düşer. Süre söylendiyse ölçülmüş oturum olarak kaydedilir. |
| "Vizeden 65 aldım, Gauss'ta zorlandım" / "40 üzerinden 30" / "fizik vizesi kötü geçti" | Sınav ekranındaki "Sınav nasıl geçti?"nin aynısı: sınavın kapsadığı konular sınavın notuyla tekrar takvimine yazılır, zor diye anılan konu başarısız sayılır, kalan sprint görevleri kalkar. Puan söylendiyse his değil **puan** esas alınır; yüzdeyi model değil kod hesaplar. Henüz yapılmamış sınava sonuç yazılmaz. |
| "Fizik vizesi için plan çıkar" | Sınav ekranının **aynı** sprint planı (kod paylaşılır: `_shared/domain/cram-plan.ts`) görev olur; dokunulmamış eski sprint görevleri yerini bırakır. Yalnızca son 7 günde; daha erkense nedeni söylenir. |
| "Fizik ödevi acil" / "artık acil değil" | Görev acil işaretlenir: görev listesinde gecikmiş işlerin bile üstüne çıkar, üzerinde "Acil" yazar, günü süre sınırı ya da ders bekletme yüzünden boşaltılırken yerinde kalır. Görev ekranındaki **Acil olarak işaretle** düğmesi aynı işi elle yapar. |
| "Yarın 9'da fizik ödevini hatırlat" / "cuma akşamı quizi hatırlat" | Telefonda o gün ve saatte bildirim kurulur ("akşam" 19.00, saat yoksa 09.00). Değerlendirme geri alınırsa hatırlatması da iptal olur. |
| "Konsept ve Feynman'ı grupla" | Bir konunun konsept ve Feynman sayfası **öğrenme kartı** olur — haftalık planın yaptığıyla aynı kart — ve tek güne gelir: aynı oturum. Biri diğerinin "üst görevi" yapılmaz (öyle olunca konsept sayfası tek başına işaretlenemiyordu). Grup kartı, adımlarının raporun sonundaki gününde durur: "grupla ve bugüne al" dendiğinde kart dünde, adımları bugünde kalmaz. |
| "Grupları dağıt" / "şu grubu ayır" | Adımlar ayrı görev olur, boş kalan kart gider (üzerinde iş yapılmadıysa silinir, yapıldıysa kenara alınır). Aynı raporda yeniden gruplanabilir. Görev ekranındaki **Grubu dağıt** düğmesi aynısını elle yapar. |
| "Salı ile perşembenin görevlerini değiştir" | İki günün kartları yer değiştirir; teslimi geçecek ödev yerinde kalır ve söylenir. |
| "Görevleri izlencedeki konu sırasına diz, günlerdeki görev sayısı aynı kalsın" | Aralıktaki kartlar konu haftasına göre sıralanıp aynı gün yuvalarına yeniden dağıtılır: her gün yine aynı sayıda kart taşır. Teslimli ve acil işler yerinde kalır. |
| "Haftayı düzenle" / "aynı konunun konsept ve Feynman'ını aynı güne koy" | Hafta düzenleyicinin kuralları bütün aralığa uygulanır: konsept ile Feynman aynı güne ve tek karta, sınav Feynman'la aynı güne ya da sonrasına, dolu gün boşaltılır. |
| "Geciken işleri dağıt" / "geciken işleri kapat" | Gecikmiş bütün açık kartlar önümüzdeki haftaya kapasiteye göre dağıtılır ya da kapatılır. |
| "Vize 1 ilk beş haftayı kapsıyor" / "finalde Carnot da var" | Sınavın konuları ayarlanır; aynı rapordaki sonuç ya da sınav planı yeni listeyi okur. |
| "Tüm görevleri İngilizce yap" | Her göreve tek tek yeni ad (bir raporda 80 göreve kadar). |
| "Az önceki değerlendirmeyi geri al" | Bu rapordan hemen önceki değerlendirme (son iki gün içinde) Geçmiş ekranındaki geri almayla aynı şekilde geri alınır; raporun geri kalanı eski hâline dönmüş plana uygulanır. Yalnızca o bir rapor: tekrar denense bile daha eskisine uzanmaz. |

Bütün taşımalar **kart kart** yapılır: bir öğrenme görevi ile iki adımı aynı güne gider. (Gün
boşaltma eskiden satırları tek tek yerleştirdiği için bir kartın adımlarını ayrı günlere
bölebiliyordu.) Her taşıma sonunda yine döngü onarımından geçer: sınav Feynman gününün önüne
düşmez.

Değerlendirme ekranında sık yazılan dört cümle tek dokunuşla eklenir, **Neler yazabilirim?**
bölümü de bütün bu cümleleri örnekleriyle gösterir.

**Gece yarısından sonra yazılan rapor biten güne sayılır.** Saat 04.00'e kadar yazdığın rapor
dünün raporudur: "bugün 20 soru çözdüm" dünkü güne, "yarın vize var" sabah başlayacak güne gider.
Ekran bunu açıkça yazar.

### Sonuç ekranı: "Ne anladım"

Sonuç ekranı artık yalnızca "3 görev güncellendi" demez; raporun nasıl okunduğunu satır satır
yazar: *"Kafes seti" tamamlandı · 8 doğru*, *"Carnot seti": takıldın; telafi görevi yarın için
eklendi*, *"Gauss seti" → Perşembe 8 Eki*, *Kimya beklemede: bugün – Pazar 4 Eki*. Bir yanlış
okuma ancak gösterilirse yakalanır; yakalandığında Geçmiş → Değerlendirmeler'den geri alınır.
Satırları model değil kod yazar, yani listede yazan şey veritabanına söylenenin ta kendisidir.
Yapılamayanlar ("teslimi bu aralıkta olduğu için yerinde kaldı", "o gün için söylediğin süre
teslimi olan işe yetmiyor") ayrı bir kutuda durur. Sorduğun sorunun cevabı da burada çıkar.

Yanıtın tamamı değerlendirme kaydına da yazılır (`daily_logs.result`): bağlantı koptuğunda telefon
yalnızca sayıları değil, bu listeyi, cevapları ve kurulacak hatırlatmaları da oradan okur.

## Değerlendirmeyi geri alma

Günlük değerlendirme bir modelle okunur; yanlış anlaşılırsa Geçmiş → **Değerlendirmeler**
ekranından geri alınır. Her değerlendirme neyi değiştirdiğini gösterir (görev geçişleri, konu
tekrarları, üretilen ve kaldırılan görevler) ve geri alma işlemi görev durumlarını, çözülen
sayılarını ve tekrar takvimini eski haline döndürür; **silinen görevler anlık görüntülerinden
aynı kimlikle geri gelir**, o değerlendirmenin ürettiği ve sen dokunmadığın görevler silinir.
Taşınan görevler geldikleri güne, kapatılan gün de eski haline döner. Aynı değerlendirme ikinci
kez geri alınamaz.

**Kaydı silme.** Aynı ekranda her değerlendirme silinebilir. Silme, geri almanın yerine geçmez;
ikisinden hangisini istediğini sen söylersin:

- *Geri al ve sil* — önce plan eski haline döner, sonra kayıt gider. Güvenli olan bu.
- *Sadece kaydı sil* — plan olduğu gibi kalır, yalnızca kayıt silinir. Geri almanın dayandığı
  anlık görüntüler de kayıtla birlikte gittiği için bu **geri alınamaz**; onay metni bunu söyler.

Her iki durumda da o değerlendirmenin oluşturduğu görevler yerinde kalır (yalnızca hangi
değerlendirmeden geldikleri bilgisi düşer) ve ekleri depolamadan silinir.

## Model seçimi

Ayarlar sekmesinde **Yapay zekâ modeli** kartı var. Sunucu, sağlayıcının kataloğundan
yalnızca yapılandırılmış çıktı (strict JSON) destekleyen modelleri listeler; ücretsiz olanlar
başa gelir. Liste **kesilmez**: bu desteği olan bütün modeller gelir (bugün 400'den fazla).
Ekranda 40'ar model çizilir; **Daha fazla göster** ve **Tümünü göster** ile hepsine ulaşılır, arama
da bütün listede çalışır. (Eskiden liste 120'de kesiliyordu; ücretsizler başta ve ada göre dizili
olduğu için, adı alfabede geride kalan ücretli modellerin çoğu hiç seçilemiyordu.) Yapılandırılmış
çıktı veremeyen modeller listede yoktur: uygulamanın her çağrısı katı JSON bekler, onlarla her
değerlendirme hata verirdi. Seçtiğin model profiline yazılır ve üç akışta da (değerlendirme, izlence, haftalık
plan) kullanılır. "Seçili modeli dene" düğmesi gerçek bir çağrı yapıp modelin çalışıp
çalışmadığını söyler.

API anahtarı uygulamaya hiç girmez: liste de test de sunucudaki `llm-models` fonksiyonundan
geçer, telefona yalnızca model adları iner. Seçimini kaldırırsan proje varsayılanına
(`LLM_MODEL` sırrı) dönülür.

### Kendi OpenRouter anahtarın

Ayarlar → **Yapay zekâ anahtarı** kartından kendi OpenRouter anahtarını girebilirsin. O andan
sonra değerlendirme, izlence, haftalık plan ve model testi çağrıları senin hesabından geçer;
anahtar girilmemişse sunucudaki proje anahtarı kullanılır.

Anahtar tek yönlü ilerler: uygulamadan veritabanına gider, orada **Vault** içinde şifreli
saklanır (`set_llm_api_key`), ve yalnızca servis anahtarıyla çalışan Edge Function onu geri
okuyabilir (`read_llm_api_key`, `authenticated` rolünden yetkisi alınmıştır). Uygulama anahtarı
bir daha göremez — profilde yalnızca son dört karakteri ve eklenme tarihi tutulur, kutucuk da
bu yüzden her zaman boş açılır. "Sil" dersen hem Vault kaydı hem bu iz silinir.

İstek başına ayrılan çıktı sınırı `LLM_MAX_OUTPUT_TOKENS` sırrıyla ayarlanır (varsayılan 8192).
Bu sınır açıkça gönderilmezse OpenRouter modelin bütün çıktı penceresini (on binlerce token)
rezerve eder ve bakiye bunu karşılamıyorsa isteği **402** ile reddeder — üstelik bu istek
OpenRouter etkinlik kaydında da görünmez.

### Uzun düşünen modeller ve süre sınırları

- **Asistan** her sunucu adımına bir Edge Function çalışanının ömrü kadar süre ayırır:
  `EDGE_WALL_CLOCK_MS` sırrı (varsayılan 150000 = Supabase Free planı; ücretli planda
  `400000`) eksi 12 sn pay. Çalışan, ömrünün yarısında yeni istek almayı bırakır ve
  istekler aynı çalışanı paylaşabilir; bu yüzden süre isteğin değil çalışanın başlangıcından
  sayılır (`EDGE_RUNTIME_POLICY`, varsayılan `per_worker`).
- **Süre adımlar arasında yenilenir.** Bir aşamanın (modelin adımı, belge yazımı, derin
  araştırmanın araması ve raporu, web okumaları) bu çalışanda yeterli süresi yoksa cevap o
  ana kadar bulduklarını `assistant_turn_relays` tablosuna yazar ve fonksiyon kendini
  `{ action: 'continue' }` ile öğrencinin kendi JWT'siyle çağırır: aşama taze bir çalışanda,
  tam süreyle başlar (`assistant-chat/relay.ts`). İzde "⏱ Süre yenileniyor" satırı görünür,
  telemetri çubuğu kaç sunucu adımı sürdüğünü söyler. Bir cevap en çok 12 çalışan ve 15 dakika
  sürer. Devredilemezse (tablo henüz yok, JWT bitmek üzere, devir isteği ulaşmadı) cevap
  eskisi gibi kalan süreyle devam eder. Web, uzun bir cevaptan önce 20 dakikadan kısa ömrü
  kalan oturum anahtarını yeniler. Fonksiyon başka bir adreste sunuluyorsa (yerel test)
  `ASSISTANT_RELAY_URL` ile kendi adresi verilir.
- Devredilemeyen bir cevapta yavaş bir model için okuma adımı ancak ardından aynı
  yavaşlıkta bir son adım sığıyorsa başlatılır; modelin hızı öğrencinin son cevaplarından
  (`usage.slowestCallMs`) öğrenilir.
- Cevap yazılırken satır 5 sn'de bir güncellenir (geçen süre izde görünür). Bir dakikadır
  kıpırdamayan bir cevap web'de "yarıda kaldı" diye gösterilir; sunucu kapanırken yazmakta
  olduğu cevapları kendisi de başarısız diye işaretler.
- Model düşünmeye bütün çıktı sınırını harcarsa (`finish_reason: length`, cevap boş) aynı
  istek bir kez daha, daha düşük akıl yürütme çabasıyla sorulur.
- **Değerlendirme, izlence ve haftalık plan** gibi uygulamanın cevabı beklediği çağrılarda bir
  model cevabına `LLM_TIMEOUT_MS` kadar süre verilir (varsayılan 105000); uygulama 140 sn bekler.

## Güvenlik

- Her tablo RLS ile korunur; her kullanıcı yalnızca kendi satırlarını görür. 186 pgTAP testi
  bunu kanıtlar (`supabase/tests/rls.test.sql`). Tekrar geçmişi uygulama için salt okunurdur:
  satırları yalnızca takvimi değiştiren veritabanı fonksiyonları yazar.
- **Görev durumu tek kapıdan değişir.** `guard_task_status` tetikleyicisi, uygulamanın
  `tasks.status`'u doğrudan PATCH ile değiştirmesini reddeder; durum yalnızca `set_task_status`,
  `skip_tasks`, `move_tasks` ve değerlendirme fonksiyonlarından geçer. Böylece tekrar takvimi
  hiçbir yoldan atlanamaz.
- **Sınav sonucu sunucuda hesaplanır.** Uygulama yalnızca "nasıl geçti" cevabını ve işaretlenen
  konuları gönderir; SM-2 değerleri `apply_exam_retro` içinde `sm2_next` ile bulunur.
- **Hız sınırı:** yapay zekâ çağıran fonksiyonlar kullanıcı başına saatte sınırlıdır
  (değerlendirme 20, izlence 10, haftalık plan önizlemesi 20, model listesi 30, model denemesi 10). Aşılınca
  uygulama "biraz bekle" der (HTTP 429, `rate_limited`). Sayaç `rate_limit_hits` tablosundadır,
  iki günden eski satırlar silinir.
- Alt tablolar ana tabloya iki sütunlu (id + user_id) yabancı anahtarla bağlıdır: başka bir
  kullanıcının verisine bağlanmak veritabanı düzeyinde imkânsızdır.
- Oturum anahtarları ve önbelleğe alınmış veriler cihazda şifreli saklanır; şifreleme anahtarı
  Android Keystore / iOS Keychain içindedir (`src/shared/lib/storage/secure.ts`).
- Yapay zekâ anahtarları yalnızca Edge Function ortamındadır, uygulamaya hiç girmez.
- İşleme durumu (`status`, `summary`, `processed_at`) istemciden yazılamaz; yalnızca sunucu
  tarafı servis anahtarıyla güncellenir.

## Çevrimdışı davranış

- Sorgu önbelleği şifreli olarak diske yazılır; bağlantı yokken son bilinen plan gösterilir.
- Görev işaretleme, düzenleme, silme, not ekleme ve çalışma süresi kaydı çevrimdışıyken
  kuyruğa alınır ve bağlantı gelince kendiliğinden gönderilir (uygulama kapanıp açılsa bile).
  Süre kayıtları kendi zaman damgalarını taşır: geç gönderilse de gerçek saatiyle yazılır.
- Hata defteri (ekleme, düzeltme, çözdüm, geri aç, silme) ve ayarlar (günlük kapasite, kapalı
  günler, otomatik haftalık plan) da aynı kuyruktadır. Değişiklik ekranda hemen görünür; her
  alanın kuyruğu sırayla boşalır (çevrimdışı eklenip sonra düzeltilen madde önce eklenir).
  Yeni maddenin kimliği cihazda üretilir; aynı yazma iki kez gitse de çift kayıt oluşmaz.
  Sunucu reddederse ekran eski haline döner ve nedenini söyler.
- Ekler (dosya, link, yeniden adlandırma, silme) kendi kuyruğundadır; dosya telefonda bir giden
  kutusunda bekler ve bağlantı kesilirse yükleme birkaç kez yeniden denenir.
- Yapay zekâ anahtarı kuyruğa girmez: bağlantı yoksa hemen hata verir, sır diske yazılmaz.
- Görevler ekranındaki şerit hem çevrimdışı olduğunu hem de kaç değişikliğin beklediğini yazar.

## Hata raporları

Öğrencinin düzeltemeyeceği hatalar (sunucu hatası, beklenmeyen istisna) kendiliğinden
`app_error_reports` tablosuna yazılır — bağlantı yok, form hatası, oturum süresi gibi beklenen
durumlar yazılmaz.

- **Uygulama:** başarısız sorgu ve yazmalar, ekranı çökerten render hataları ve React dışında
  yakalanmayan JS hataları `report_app_error` RPC'siyle gönderilir
  (`src/shared/api/telemetry`). Aynı hata 10 dakikada bir kez, bir çalıştırmada en çok 20 rapor;
  sunucu da kullanıcı başına saatte 30 ile sınırlar. Uygulamayı kapatan hata cihaza yazılır ve
  bir sonraki açılışta gönderilir. Geliştirme derlemesinde yalnızca konsola yazılır.
- **Edge Functions:** 500 ve üstü her yanıt, istek kimliğiyle birlikte aynı tabloya yazılır.
- Aynı hata tek **grupta** toplanır: nerede olduğu (sorgu, ekran ya da fonksiyon) ve mesajı, içindeki
  kimlikler ve sayılar çıkarılarak karşılaştırılır — "görev 3fa8… başarısız" ile "görev 9c85…
  başarısız" aynı gruptur. Raporlar 90 gün sonra silinir.

### Haftalık hata özeti

Her **pazartesi 06:17 UTC**'de (`error-digest` cron işi, `send_error_digest`) geçen haftanın özeti
saklanır ve yöneticilere push bildirimi olarak gelir: kaç hata, kaç grup, geçen haftayla farkı ve en
sık yaşanan. Bildirime dokununca **Hata özeti** ekranı açılır. Hata olmayan hafta saklanır ama
bildirilmez.

Ekran (Ayarlar → Geliştirici → Hata özeti; yalnızca yöneticiler görür): son 7 gün, son 30 gün ya da
geçmiş haftalar; hata / grup / öğrenci / yeni grup / **geri dönen** sayıları; uygulama ve sunucu
dağılımı; sürümler; en çok yaşanan 10 grup. Bir gruba dokununca arkasındaki raporlar açılır
(zaman, sürüm, işlem, istek kimliği, yığın izi; öğrenci yalnızca kısa bir etiketle). **Düzeltildi
olarak işaretle** dediğin grup yeniden görülürse "geri döndü" diye en üste çıkar.

Kurulum tek seferlik, panodan (SQL Editor):

```sql
-- Kendini yönetici yap (uygulamadan kimse kendini yönetici yapamaz):
insert into public.app_admins (user_id)
select id from auth.users where email = 'sen@ornek.com';

-- İsteğe bağlı: özet e-postayla da gelsin (Resend; 'from' doğrulanmış alan adı ister,
-- vermezsen onboarding@resend.dev yalnızca kendi adresine gönderir):
select vault.create_secret('<resend api key>', 'resend_api_key');
select vault.create_secret('sen@ornek.com', 'error_digest_email');
select vault.create_secret('Tekrar <hatalar@alanadin.com>', 'error_digest_from');
```

Push için telefonda tekrar hatırlatmalarının push olarak açık olması (bkz. Tekrar döngüsü) yeterli:
özet, yöneticinin kayıtlı cihazlarına gider. Ham raporlara panodan da bakılabilir:

```sql
select created_at, source, kind, message, detail->>'where', app_version, platform
  from app_error_reports order by created_at desc limit 50;
```

## Çalışma döngüsü

Uygulama, öğrencinin kendi çalışma sistemini bilir ve görevleri ona göre üretir:

| Adım | Etiket | Ne zaman |
|---|---|---|
| 1 | **Concepts** | Konu işlendikten sonra: ünitenin konsept sayfasına bağlantılarıyla ekle |
| 2 | **Feynman** | Aynı gün, hemen ardından: boş kâğıda sıfırdan anlatma |
| 3 | **Sınav** | **Feynman'la aynı gün ya da sonrası**: 10 soruluk otomasyon sınavı (hocanın materyali varsa önce o) |
| 4 | **Sınav · ileri seviye** | "Elimde zor sorular var" işaretliyse, aynı turda dördüncü görev olarak |

Konsept ve Feynman **hep aynı güne** konur, çünkü öğrenci ikisini arka arkaya yapıyor. Sınav
Feynman'dan **önceye asla düşmez**: aynı gün ya da sonraki bir gün olur. Plan, yer varsa önce
aynı günü dener. (Eskiden sınav her zaman ertesi güne itiliyordu.) Haftalık plan, hafta düzenleyici
ve değerlendirmedeki taşımalar aynı kuralı kullanır. İkisi bir güne sığmazsa plan onları ayırır ve
bunu not olarak söyler.

Görevler bu üç etikete göre gruplanır; Görevler ve Hafta ekranlarındaki filtre
çubuğundan etikete göre süzebilirsin. Bir kart, **adımlarının etiketleriyle de** bulunur: öğrenme
kartı hem Concepts hem Feynman süzgecinde görünür (eskiden Feynman süzgeci gruplu Feynman
sayfalarının hiçbirini göstermiyordu).

Adımlar sıra atlamaz: konu çalışılmadan problem seti gelmez. Aynı gün art arda da
planlanabilir, günlere de yayılabilir — kapasiteye bağlı.

Tekrar (aralıklı tekrar) zamanı gelen konu kısa döngüyü alır: **Feynman sayfası + sıradaki sınav.**

İleri seviye bayrağı iki yerden açılır: ders sayfasındaki konu satırındaki anahtardan ya da
günlük değerlendirmede "bu konudan elimde zor sorular var" demekle. Kendiliğinden hiç açılmaz.

## Ders programı

Dersler → **Ders programı**: haftalık ders saatlerini gün gün girersin. Program sen
değiştirmedikçe aynı kalır. Planlayıcı bunu iki şekilde kullanır:

- **Görevler dersin işlendiği günlere dağıtılır.** Çarşamba–cuma dersinin konuları çarşamba ve
  cumaya yayılır; adımlar sırasını bozmaz, geriye gitmez.
- Ders saati olan günün çalışma bütçesi kısılır; dolu günlere daha az iş düşer.
- **Laboratuvar saatleri planlamaya hiç girmez.** Programda "Laboratuvar" işaretlersen o saat
  yalnızca günü dolu sayar; ders günü sayılmaz ve o konuda görev üretilmez.
- **Okul quizleri de planlamaya girmez.** Onları kendin yürütürsün.
- Ders programını telefon takviminden içe aktarabilirsin (Ders programı → Takvimi tara).
  Yalnızca adı veya kodu bir dersle eşleşen kayıtlar eklenir, eşleşmeyenler listelenir.

## Yapay zekâ akışları

| Fonksiyon | Ne yapar |
|---|---|
| `ingest-syllabus` | PDF metnini çıkarır, ders/konu/sınav bilgisini yapılandırılmış çıktı olarak alır, tek transaction'da yazar. Sınav yalnızca hafta numarasıyla verilmişse (izlencede tarih yoksa) o haftanın pazarına konur |
| `daily-checkin` | Günlük raporu ve eklenen dosyaları okur; ne yapıldığını sınıflandırır, planı deterministik kodla günceller |
| `generate-weekly-plan` | Sınav yakınlığı, tekrar zamanı ve zayıf konulara göre haftalık planı üretir; öğrencinin isteğini ("diferansiyele ağırlık ver") planlayıcı ayarlarına çevirir, önce önizler, uygulananı geri alınabilir tutar |
| `llm-models` | Kullanılabilir modelleri listeler ve seçilen modeli gerçek bir çağrıyla dener |

Ortak kural: **model yalnızca sınıflandırır ve yazar; tarih, durum ve planlama kararlarını
deterministik kod verir.** Model erişilemezse haftalık plan şablon metinlerle yine oluşur.

### Değerlendirme modelinin gördüğü

- **"/" ile başlayan mesaj bir komuttur.** "/bugüne diferansiyel görevleri ekle" bir rapor değil, istektir:
  ilerleme olarak okunmaz. Tek bir okuyucu (`COMMAND_PROMPT`) öğrencinin bütün durumunu alır — her konunun
  döngüde nerede olduğu (hangi adım bitti, hangisi hangi gün bekliyor, tekrar günü), dersin işlenip
  işlenmediği, derslerin günleri ve dönem haftası, sınavların konuları, önümüzdeki 14 günün bütçesi ve
  dolu dakikaları — ve işi bundan seçer: bekleyen adımı taşır, yarım döngünün sıradaki adımını, işlenmiş
  ama başlanmamış konunun konsept + Feynman oturumunu, zamanı gelen tekrarı ekler (`studySteps`).
  Planlayıcı bunları döngüye göre denetler: yapılmış ya da bekleyen adım tekrar eklenmez, eksik önceki
  adım aynı güne öne eklenir, döngüsü bitmemiş konuya tekrar konmaz, bütçe aşılırsa söylenir. Komut da
  her değerlendirme gibi geçmişten geri alınabilir.
- **"Kapasiteyi aşabilirsin" sınırı kaldırır.** Bir değerlendirme ya da komut bunu söylediğinde (ya da
  "sığmasa da koy", "bu hafta sınıra takılma"), söylenen gün ya da aralık için kapasite kuralı kalkar:
  o günlerde dolu diye hiçbir iş kaydırılmaz, başka günlerin taşan işi de oraya yığılmaz. Aralık
  değerlendirmenin kaydında tutulur (`daily_logs.capacity_free_from/until`), sonraki değerlendirmeler de
  ona uyar; değerlendirme geri alınınca sınır geri gelir. Haftalık plan isteğinde aynı söz haftanın
  yükünü artırır.
- **Öğrencinin taşıdığı görev yerinde kalır.** "Bunu bugüne al" dendiğinde gün dolu olsa bile o görev
  kaydırılmaz; yer gerekiyorsa kimsenin yerleştirmediği işler kaydırılır.

- **İki okuyucu, aynı anda.** Rapor iki modele paralel okunur: biri **ne oldu** (bitenler, takılmalar,
  süre, plan dışı çalışma, sınav sonucu), öbürü **ne değişsin** (silme, taşıma, yeni iş, günler, dersler,
  sınav takvimi, hatırlatma, sorular). Her biri şemanın yarısını ve yalnızca kendi kurallarını alır;
  cevaplar birleştirilir, sonrası aynıdır. Tek şema her yeni cümleyle büyüyordu ve ucuz modeller otuz
  listeyi birden doldururken hepsinde kötüleşiyordu; tek şema bugün 887 düğüm olurdu, iki okuyucu 306
  ve 586. Paralel oldukları için süre uzamaz; istem iki kez gönderildiği için girdi maliyeti artar.

- **Kısa tutamaçlar, UUID yok.** Görevler T1, T2…, konular K1…, dersler D1…, sınavlar S1…, hata
  defteri H1… olarak listelenir. Model yüz satırlık listeden 36 karakterlik kimliği kopyalarken tek
  harfi şaşırdığında o cümle sessizce düşüyordu; "T12" yarım kopyalanamaz ve on kat daha az yer
  kaplar. Cevaptaki tutamaçlar planlayıcıya gitmeden gerçek kimliklere çevrilir
  (`daily-checkin/aliases.ts`); tanınmayan her şey eskisi gibi reddedilir.
- **Takvim tablosu.** İstemde rapor gününün on gün öncesinden on dört gün sonrasına her gün, o güne
  karşılık gelen sayıyla yazılıdır (`daysAhead 3 = Cuma 2 Eki`). Model "cumaya" için saymaz, bakar.
  Görev satırları da günlerini aynı sayılarla söyler, "dünkü set" doğrudan eşleşir.
- **Kartın bütünlüğü.** Bir adım satırı hangi kartın adımı olduğunu söyler (`step of T1`), kart
  satırları listede yan yana durur.
- **Bozuk tek madde bütün raporu düşürmez.** Cevap şemadan bütün olarak geçemezse madde madde
  doğrulanır: geçen her madde tutulur, geçmeyen atılır ve sayılır (`llm_output_salvaged` olayı).
  Eskiden yirmi listeden birindeki tek yanlış değer, yarım sayfalık raporu hata ekranına çevirirdi.

### Giden ve gelen JSON'a konan sınırlar

Model çağrıları iki yönde de doğrulanır (`supabase/functions/_shared/llm/guards.ts`):

| Nerede | Ne yapılır |
|---|---|
| Şema (giden) | `$ref`, `allOf`, `oneOf` gibi sağlayıcılar arasında taşınmayan anahtarlar reddedilir; derinlik ve düğüm sayısı sınırlanır |
| İstem (giden) | İzlence metni, rapor ve dosya içerikleri kontrol karakterlerinden temizlenir, kırpılır; toplam istem 60.000 karakteri aşamaz |
| Yanıt (gelen) | 200.000 karakteri aşan gövde okunmadan reddedilir; JSON nesne olmak zorundadır, derinlik ve düğüm sayısı sınırlıdır, sonra Zod şemasından geçer |
| Reddedilen çıktı | İlk 400 karakteri `llm_output_rejected` olayıyla loglanır; telefona ham model çıktısı hiç inmez |

Şema sınırları (derinlik 14, 1200 düğüm) gerçek şemaların üstünde pay bırakır ve
`_shared/llm/real-schemas.test.ts` bu payı ölçer. Sınırların gerçek şemalara teğet geçmesi bir
kez tüm yapay zekâ çağrılarını sessizce durdurdu: koruma, koruduğu şeyle birlikte test edilir.

Sayısal alanlarda şemaya sınır yazılmaz (bazı sağlayıcılar reddediyor); değerler kod
tarafında kırpılır. Sınav modunda ise SM-2 değerleri hiç istemciden gelmez: veritabanı
`sm2_next` ile kendisi hesaplar.
