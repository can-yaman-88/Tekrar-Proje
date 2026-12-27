# Bekleyen öneriler

Kullanıcıya önerilen ve **onaylanan** ama henüz **yapılmayan** işler. Kart önerileri 1–4 2026-10-20'de yapıldı (aşağıda "Yapılanlar"). Kalan: hata defteri "Kendini sına" ve kardeş kartları gömme.

- Kullanıcı "kart önerilerini yap", "önerdiğin kart işleri" ya da "hata defteri kendini sına" dediğinde bu dosyayı oku.
- Bir öneriyi bitirince bölümünü bu dosyadan sil, yerine bir satır not bırak: tarih, ne yapıldı, migration adı. Hepsi bitince dosyayı sil ve `AGENTS.md`'deki bağlantıyı kaldır.
- Kullanıcı Türkçe konuşur. Arayüz metinleri Türkçe, kod yorumları İngilizce.

## Her öneri için geçerli kurallar

- **Kapsam yalnızca web.** Yeni özellikler `web/` altına gider. Telefon uygulaması ayrı depoda (`Tekrar-Mobil`); kullanıcı istemedikçe ona dokunma.
- **Geriye uyumluluk.** Veritabanı ve Edge Function'lar mobil uygulamayla ortak. Değişiklikler geriye uyumlu olmalı; telefonun okuduğu bir şey değişirse Tekrar-Mobil'de `npm run sync:shared`, `npx tsc --noEmit` ve `npx jest` geçmeli.
- **Migration'lar.** Yeni migration en son dosyanın üstüne eklenir. Şu an en son dosya `supabase/migrations/20261023000000_mas.sql`. `20261020000000`, `20261020000100`, `20261021000000` ve `20261021000100` henüz prod'a gitmedi.
  - Yerelde `npx supabase migration up --local` ile uygula.
  - **Asla `supabase db reset` çalıştırma**, yerel veritabanında kullanıcının gerçek verisi var.
  - Ardından `npm run db:types` çalıştır, `_shared/database.types.ts` yenilensin.
- **Yayına alma.** Prod deploy'u kullanıcı kendisi, adım adım yapar. Sen deploy etme, sırayı söyle: `npx supabase db push` → `scripts/deploy-backend.sh` → web.
- **Commit.** Kullanıcı istemedikçe commit atma.
- **Test.** Her test türünün komutu:

  | Test | Komut |
  |---|---|
  | Web | `cd web && npm run check` (tip kontrolü, lint, vitest) |
  | Veritabanı | `npx supabase test db` (pgTAP, `supabase/tests/`) |
  | Deno | Docker ile: `docker run --rm --user $(id -u):$(id -g) -e DENO_DIR=/tmp/deno -e NO_COLOR=1 -v "$(pwd):/repo" -w /repo/supabase/functions/<fn> denoland/deno:latest deno test --allow-all` |
  | Tarayıcı | puppeteer-core + Firefox headless. Web sunucusu: `cd web && npx vite --port 5174 --strictPort --mode localstack`. `web/.env` prod'u gösterebilir, bu yüzden localstack modu şart. Edge function'lar: `npx supabase functions serve`. Test kullanıcılarını sonunda sil. |

- **Katman kuralları.** Web FSD düzeninde: `app > core > pages > widgets > features > entities > shared`.
  - Bir katman yalnızca altındakini import eder. Feature başka bir feature'ı, widget başka bir widget'ı import edemez.
  - Dilimler yalnızca kendi `index.ts`'leri üzerinden kullanılır.
  - ESLint (`eslint-plugin-boundaries`) bunu denetler.

## Yapılanlar

- **2026-10-20 — Kart önerileri 1–4 (mühendislik kartları).** Migration `20261021000000_engineering_cards.sql`.
  - 5 kart tipi (`cards.card_type`: `first_step`, `cloze_boundary`, `sanity_check`, `trap_correction`, `quiz_variant`) ve `cards.student_note`.
  - Hata defteri artık tetikleyiciyle kart yapmıyor. Madde "bekliyor" işaretlenir (`topic_mistakes.card_pending_since`), yeni `card-writer` Edge Function'ı yazar ya da belirsiz bulur (`card_eligible = false`).
  - Quiz yanlışları şıksız ikiz soru (`quiz_variant`) ya da "ilk adım" kartı olur (`assistant-chat/artifacts.ts`).
  - Boşluk ayrıştırıcısı süslü parantez sayıyor; formül içindeki boşluk kutu olarak çiziliyor (`_shared/domain/cloze.ts`).
  - "Bu kart kötü" menüsü (Sil / AI ile yeniden yaz / İkiye böl), `replace_card` RPC'si.
  - `lapses` sunucuda sayılıyor (günde bir, yeni kartın ilk günü sayılmaz). `LEECH_LAPSES = 3`, oturumda uyarı şeridi.
  - Bugün ekranında "Kart Tekrarı · N kart · ~M dk" satırı; süre kuralı `_shared/domain/card-day.ts`.
  - Feynman/Sınav yüksek başarıyla bittiyse konunun kartları ertesi güne kalır (`restedTopicIds`).
  - Önerilen "neden işareti" (`cards.flag`) yerine spesifikasyondaki Sil / Yeniden yaz / Böl yapıldı. Mobil'e dokunulmadı (kullanıcı kararı).

## Not merkezi ek önerileri (sunuldu, kullanıcı henüz onaylamadı)

Not merkezinin üç aşaması 2026-11-01'de bitti (`AGENTS.md` › Not merkezi). Aşamalar sırasında kullanıcıya şunlar da önerildi; **onay gelmeden yapma**, kullanıcı isterse buradan başla:

- Sınav öncesi "kopya kağıdı": bir dersin notlarındaki `> [!formul]` / `> [!sinav]` kutularını tek PDF'te toplamak (mevcut MathJax PDF hattı).
- Notlarda aralıklı okuma: güveni düşük (`properties.confidence`) ya da uzun süredir açılmamış, yaklaşan sınavın konularına bağlı notlar Bugün'de "göz at" satırı.
- Boşluk dedektörü: müfredatta notu olmayan konular, hiçbir yere bağlanmayan notlar — haftalık özette.
- Obsidian kasası içe/dışa aktarma (Markdown + `[[bağlantılar]]` + frontmatter'da tür/etiket/özellikler; beyaz tahtalar `.canvas`).
- Hata defteri maddesinden "Notunu yaz": `[[mistake:<id>]]` bağlı kavram notu.

## Kartların bugünkü hali

| Ne | Nerede |
|---|---|
| Tablo, tetikleyiciler, `record_card_review`, `replace_card` | `supabase/migrations/20261019000000_cards.sql`, `…20261021000000_engineering_cards.sql` |
| Kart tipleri, `LEECH_LAPSES = 3`, yazar şemaları | `supabase/functions/_shared/contracts/cards.contract.ts` |
| Mühendislik kart yazarı (talimat, şık sökücü, kalite kapıları) | `supabase/functions/_shared/cards/engineering.ts` |
| Hata defterinden kart, kartı yeniden yaz/böl | `supabase/functions/card-writer/` |
| Quiz ikizleri | `supabase/functions/assistant-chat/artifacts.ts` → `quizCardSources()`, `quizCardRows()` |
| Süre kuralı, dinlenen konular | `supabase/functions/_shared/domain/card-day.ts` |
| Somutluk filtresi | `supabase/functions/_shared/domain/mistake-quality.ts` |
| Çalışma oturumu, "Bu kart kötü", onarım penceresi | `web/src/features/card-review/` |
| Bugün satırı | `web/src/pages/today/model/useTodayCards.ts` |

Kalan küçük iş:

- **Kardeşleri göm.** `queue.ts` → `buildQueue` aynı `group_id`'li kardeş kartları hâlâ aynı gün art arda sorabiliyor. Günde tek kardeş sorulsun; `queue.test.ts`'e test ekle.

## 5. Hata defteri: "Kendini sına" modu

**Sorun.** Hata defteri okunup geçiliyor. "Doğrusu" yazılı maddeler, cevap görünmeden sorulursa çok daha etkili. Ama "Otomatik kart" kapalıyken bunlar karta da dönüşmüyor.

**Öneri.** "Kendini sına" düğmesi iki yerde olsun: hata defteri sekmesinde (`pages/notebook` → MistakesTab) ve konu tekrarı sayfasında (`pages/topic-review`, tekrara başlamadan önce).

- **Hangi maddeler.** Yalnızca açık ve "Doğrusu" yazılmış maddeler. Konu tekrarı sayfasında yalnızca o konununkiler.
- **Akış.**
  - Madde gösterilir, doğrusu gizlidir.
  - Öğrenci önce kendisi söyler, sonra "Göster"e basar.
  - Ardından "Biliyordum" ya da "Bilmiyordum" der.
- **Kapanma.** Üç farklı günde "Biliyordum" denen madde için "Hata defterinde kapat" önerilsin. Kartlardaki `mistake_ready` mantığının aynısı.
- **Kartlardan bağımsız.** Kart oluşturmaz, Kartlar'daki FSRS takvimine karışmaz.

**Nasıl.**

- **Veri.** Önerim: yeni RPC `record_mistake_check(p_mistake_id uuid, p_knew boolean, p_on date)`.
  - Yeni tablo `mistake_checks (id, user_id, mistake_id, knew, checked_on, checked_at)` ya da `topic_mistakes`'e sayaç sütunları. Ayrı tablo geçmişi korur ve geri almayı kolaylaştırır.
  - RPC `ready` (üç farklı günde biliyordu) döndürsün.
  - RLS ve pgTAP testleri yazılsın.
- **Arayüz.** Oturum bileşeni `features/mistake-book` içinde olsun, örneğin `ui/MistakeSelfTest.tsx` ve `model/useMistakeSelfTest.ts`.
  - Görünüm `features/card-review/ui/ReviewSession.tsx` ile uyumlu olsun: kısayollar Boşluk = göster, 1 = bilmiyordum, 2 = biliyordum.
  - Ama feature başka feature'ı import edemez. Ortak bir parça gerekirse `shared/ui`'ye taşı.
- Belirsiz maddeler (`isVagueMistake`) bu oturuma girmesin. Doğrusu olmayanlar için "Doğrusunu yaz" yönlendirmesi kalsın.

**Bitti sayılır:**

- İki sayfada da düğme var.
- Doğrusu gizli başlıyor.
- Üç gün sonra kapatma öneriliyor.
- pgTAP ve tarayıcı testleri geçiyor.
