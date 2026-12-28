# Rondelet web

Rondelet'in web uygulaması (`tekrar-web`). Sunucu tarafıyla (`../supabase`) aynı Zod sözleşmelerini,
alan kurallarını ve veritabanı tiplerini paylaşır; tipler tek yerde üretilir, web ayrıca kopya tutmaz.

React 19 · TypeScript (strict) · Vite · Tailwind CSS 4 · TanStack Query · React Router · Supabase JS ·
Zod · Lucide.

## Geliştirme

```fish
cd web
npm install
cp .env.example .env.local      # VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY (npx supabase status)
npm run dev                     # http://localhost:5173
```

Yerel yığın (`npx supabase start`) ve Edge Function'lar kök README'deki gibi çalıştırılır.

## Kontroller

```fish
npm run typecheck   # tsc --noEmit
npm run lint        # ESLint, katman sınırları dahil
npm test            # Vitest
npm run build       # tip kontrolü + üretim derlemesi (dist/)
```

CI'da `Web` işi aynı dördünü koşar.

## Katmanlar

Feature-Sliced düzen; import yönü ESLint (`eslint-plugin-boundaries`) ile
zorunlu: `routes → core → pages → widgets → features → entities → shared → contracts`. Dilimler
yalnızca `index.ts` üzerinden kullanılır.

| Katman | Yer |
|---|---|
| Rotalar | `src/app` — `router.tsx` (sayfalar ilk ziyarette ayrı parça olarak yüklenir) |
| Başlangıç ve kabuk | `src/core` — sağlayıcılar, oturum dinleyicisi, saat dilimi eşitleme, hata yakalama, beş bölümlü menü + üst bar kabuğu |
| Sayfalar / widget'lar / özellikler / varlıklar | `src/pages`, `src/widgets`, `src/features`, `src/entities` |
| Ortak altyapı | `src/shared` — Supabase istemcisi, React Query, telemetri, hata türleri, tarih, tema, arayüz kiti |
| Sözleşmeler | `@contracts/*`, `@domain/*`, `@db` → `../supabase/functions/_shared` |

## Ekranlar

Menü beş bölümdür: Bugün, Plan, Dersler, Tekrar, Asistan (bilgisayarda solda, telefonda altta); öteki ekranlar bölümlerin
içinde sekmedir (`src/shared/config/sections.ts`). Ayarlar ve Geçmiş hesap menüsündedir.

| Yol | Ekran |
|---|---|
| `/` | Bugün: sıradaki iş ve tek ana düğme (Başla → Bitirdim), kalan işler sade listede (satıra dokununca adımlar, “Yarına bırak”), tek satır uyarı, en yakın sınav ya da teslim, bugünkü süre, Günü kapat |
| `/week` | Hafta: yedi günlük pano (geniş ekranda sütunlar, dar ekranda liste), dört hafta geri sekiz hafta ileri |
| `/tasks/:taskId` | Görev: tamamla / acil, alt adımlar ve "Grubu dağıt", ödev dağılım tablosu, düzenleme, notlar, çalışma süresi (grup görevinde adım seçici; tam ekranda "Adım değiştir"), ekler |
| `/check-in` | Günlük değerlendirme: serbest metin ve `/` komut modu, hazır cümleler, "Neler yazabilirim?" çekmecesi, dosyalar (F1, F2…), "Ne anladım" sonuç ekranı |
| `/history` | Geçmiş: değerlendirmeler (geri al, geri al ve sil, sadece kaydı sil), biten işler ve uygulanan planlar (`?tab=plans`: asistanın ve Pazartesi otomatik planının planları, geri alma). Haftalık plan sayfası yok: plan asistanla kurulur, "Planla" düğmeleri asistanı istek yazılı açar; kalıcı plan kuralları asistanın hafıza çekmecesinde, otomatik plan Ayarlar'da |
| `/weekly-summary` | Haftalık özet: biten/takılan, gün gün süre, derslere göre süre (Focus Timer dahil), etiketler, tahmin–gerçek, zorlanılan konular, gelecek haftanın tekrarları |
| `/assistant`, `/assistant/:threadId` | Çalışma asistanı: açılıp kapanan sohbet grupları (menüden ya da sürükle-bırak), `@ # /` mesaj kutusu, 📋 durumu gönder ve yetenek anahtarları, canlı araç izi (uzun cevapta "⏱ Süre yenileniyor"), atıflar, kartlar; sağda 4 sekmeli çalışma tuvali (Plan & Gidişat, Feynman, Canlı sınav, Dosyalar); hafıza çekmecesi. `?ask=…&ref=topic:<id>` soruyu hazır yazar |
| `/cards`, `/cards/review` | Kartlar: FSRS (ts-fsrs) ile tekrar; hata defteri kayıtları ve mini sınav yanlışları kendiliğinden kart olur, asistan taslak yazar (onaylanınca girer), elle soru–cevap / boşluk doldurma / fotoğrafta yer kapatma. Çalışma: Boşluk göster, 1–4 değerlendir, Z geri al, E düzenle; `?topic= ?course= ?exam=` süzgeç. Günlük kapasiteden düşülmez; günde yeni kart sınırı profilde |
| `/exam-analysis` | Sınav analizi: çıkmış sınavlar (`past-exam` fonksiyonu) sorulara ayrılır, konulara bağlanır; konu sıklığı, soru türleri, tekrar eden fikirler, öneriler — planlamaya dokunmaz. Numaralardan soru seçilir (farklı sınavlardan), sepetten "Asistana sınav hazırlat" asistanı Q1, Q2… etiketleriyle açar |
| `/notebook` | Defter: tekrarlar ve hata defteri |
| `/review-radar`, `/progress` | Zayıf konular, Gidişat |
| `/courses`, `/courses/:courseId` | Dersler ve ders sayfası: konular hafta hafta (döngüye al/çıkar, zor soru), sınav ekle/tarih/sil, çalışma süresi |
| `/topics/:topicId`, `/exams/:examId` | Konu (SM-2, "Bugün tekrar ettim", ekler, hata defteri) ve sınav modu |
| `/settings` | Ayarlar, beş grupta (`?grup=`): Hesap ve veriler, Dersler ve dönem, Planlama, Görünüm ve bildirimler, Gelişmiş |

Veritabanı tipleri kökte `npm run db:types` (`supabase gen types`) ile üretilir; web ayrıca bir kopya
tutmaz.

## Web'e özgü davranışlar

- **Önbellek tarayıcıya yazılmaz.** Öğrencinin verisi sunucuda ve bellekte kalır; ortak bir
  bilgisayarda sekme kapanınca iz bırakmaz. Bu yüzden çevrimdışı yazma kuyruğu yoktur: bağlantı
  yokken üst barda "Çevrimdışı" rozeti görünür, istekler bağlantı gelince yeniden denenir.
- **Hata raporları** (`report_app_error`, `platform = 'web'`): sorgu/yazma hataları, ekran
  hataları (rota hata sınırı ve kök sınır) ve React dışında yakalanmayan hatalar (`error`,
  `unhandledrejection`). Aynı hata 10 dakikada bir kez gider; tekilleştirme `localStorage`'da
  tutulduğu için sayfa yenilense ya da hata birkaç sekmede birden olsa da tek rapor olur. Bir sayfa
  yüklemesinde en çok 20 rapor. Geliştirme sunucusunda yalnızca konsola yazılır.
- **Yayından sonra eski sekmeler**, artık var olmayan kod parçalarını isterse sayfa bir kez
  kendiliğinden yenilenir (`vite:preloadError`).
- **Saat dilimi**: her girişte ve sayfa açılışında tarayıcının IANA saat dilimi profile yazılır
  (farklıysa). Ayarlar → Saat dilimi farkı gösterir ve elle yeniden denemeyi sağlar.
- **Ekler** tarayıcıdan doğrudan yüklenir (dosya seç ya da kartın üstüne sürükle-bırak); yükleme
  sürerken satır listede "yükleniyor…" diye görünür, hata olursa geri çekilir ve nedeni söylenir.
  PDF ve görseller sayfadan ayrılmadan önizlenir; "Yeni sekmede aç", "İndir" ve (tarayıcı
  destekliyorsa) "Paylaş" `⋯` menüsündedir.
- **Link adı**: tarayıcı başka bir sitenin sayfasını okuyamadığı (CORS) için sayfa başlığı yalnızca
  YouTube'da (oEmbed) alınır; diğer linkler adı boş bırakılırsa "Site · Yol" olur
  ("Vikipedi · Gauss yasası").
- **Focus Timer** web'den açılamaz (Android uygulaması); telefonda tutulan oturumlar görev
  ekranındaki süre geçmişinde kaynağıyla birlikte görünür ve silinebilir.
- **Değerlendirme taslağı** tarayıcıda saklanır: sayfa yenilense ya da sekme kapansa da yazdığın
  kaybolmaz. Gönderilmiş ama cevabı gelmeden kapanan bir rapor, sayfa yeniden açılınca sunucudan
  okunur ve sonucu gösterilir; ikinci kez yazdırılmaz. Çıkış yapınca taslak silinir.
- **Gece yarısı kuralı:** 00:00–04:00 arasında yazılan rapor biten güne sayılır ve form bunu söyler.
- **Hatırlatmalar** ("yarın 9'da hatırlat") tarayıcı kapalıyken çalamayacağı için sonuç ekranında
  `.ics` takvim dosyası olarak verilir; takvime eklenince zamanı gelince takvim hatırlatır.
- **Plan önizlemesi** sunucuda 1 saat saklanır; sayfa geri sayımı gösterir, süre dolunca ya da
  hafta o arada değişince "Uygula" yerine "Yeniden önizle" çıkar.
- **Günün yükü** bir kez sayılır: kapsayıcı bir görevin (öğrenme kartı, adımlı ödev) dakikası
  adımlarınınkidir; ikisi birden sayılmaz (`workMinutes`).

## Yayınlama

`npm run build` çıktısı (`dist/`) herhangi bir statik barındırmaya konabilir. İki ayar gerekir:

1. **SPA geri dönüşü:** bilinmeyen her yol `index.html`'e düşmeli (ör. Netlify `_redirects`:
   `/* /index.html 200`, Vercel `rewrites`, nginx `try_files $uri /index.html`).
2. **Supabase Auth adresleri:** panoda Authentication → URL Configuration altında sitenin adresi
   *Redirect URLs* listesine eklenmeli; kayıt onayı bağlantısı öğrenciyi oraya, giriş yapmış olarak
   getirir.

`VITE_SUPABASE_URL` ve `VITE_SUPABASE_ANON_KEY` derleme sırasında gömülür; anon anahtar herkese
açık olacak şekilde tasarlanmıştır, veriyi RLS korur. Yapay zekâ anahtarları tarayıcıya hiç girmez.
