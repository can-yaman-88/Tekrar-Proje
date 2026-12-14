# Not merkezi — aşamalar

Kullanıcı 2026-11-01'de Notion + Obsidian karışımı bir not merkezi istedi (32 özellik) ve işi 3 aşamaya bölüp ilkini bitirmemi söyledi. **Üç aşama da yapıldı** (2026-11-01).

- Kullanıcı "not merkezi", "2. aşama", "notların devamı" dediğinde bu dosyayı oku.
- Bir aşamayı bitirince bölümünü "Yapılanlar"a taşı (tarih, migration adı). Hepsi bitince dosyayı sil ve `AGENTS.md`'deki bağlantıyı kaldır.
- Kullanıcı Türkçe konuşur. Arayüz metinleri Türkçe, kod yorumları İngilizce.

## Her aşama için geçerli kurallar

- **Kapsam yalnızca web + backend.** Telefon uygulamasına (ayrı depo, `Tekrar-Mobil`) dokunma (kullanıcının kalıcı kararı). Değişiklikler geriye uyumlu olmalı; ortak `database.types.ts` değişirse Tekrar-Mobil'de `npm run sync:shared` sonrası `npx tsc --noEmit` geçmeli.
- **Tek kaynak Markdown.** Notun metni `notes.body` (Markdown). İstekte önerilen `content_json` + `content_md` ikili saklama yapılmadı: iki kopya birbirinden kayar; asistan, arama, dışa aktarma ve veritabanındaki bağlantı ayrıştırıcısı hepsi Markdown okur. Notion'un blokları Markdown olarak yazılır (callout, açılır blok, `/` menüsü).
- **Bağlantı dilbilgisi** `supabase/functions/_shared/domain/note-links.ts` ile `public.parse_note_links` (SQL) aynı kuralları okur; birini değiştirirsen ikisini de değiştir ve iki test dosyasını (`note-links.test.ts`, `supabase/tests/note_center.test.sql`) birlikte güncelle.
- **Migration'lar.** Yerelde `npx supabase migration up --local`, sonra `npm run db:types`. Asla `supabase db reset` yok (yerelde kullanıcının gerçek verisi var).
- **Yayın.** Kullanıcı kendisi, sırayla yapar: `npx supabase db push` → `scripts/deploy-backend.sh` (assistant-chat) → web.
- **Testler.** Web: `cd web && npm run check`. pgTAP: `npx supabase test db`. Deno: Docker (`AGENTS.md`'deki komut). Tarayıcı: puppeteer-core + Firefox, `--mode localstack` sunucu.

## Yapılanlar

### 1. aşama — Not merkezi ve bilgi ağı (2026-11-01)

Migration `20261101000100_note_center.sql`:

- `notes.kind` (`general`, `lecture`, `concept`, `feynman`, `daily`), `daily_date` (günde bir; ad = gün, yeri Genel), `tags text[]` (veritabanı toparlar: `#` yok, boşluk `-`, her biri bir kez, en çok 20 × 40 karakter), `archived_at`, `link_key` (başlığın katlanmış hali).
- `note_links`: her kayıtta notun metninden okunur (tetikleyici). `[[Başlık]]`, `[[Başlık|görünen]]`, `[[Başlık#Bölüm]]`, `![[Başlık]]`, `[[topic:<uuid>|Ad]]` (course, topic, task, exam, mistake, file). Kod içindeki bağlantı metindir. Aynı başlıklı iki notta eskisi kazanır. Henüz olmayan nota bağlantı "hayalet" olarak bekler; o başlıkla not yazılınca bağlanır. Not yeniden adlandırılınca diğer notlardaki eski adlı bağlantılar yeni adla yeniden yazılır. Silinen notun bağlantıları yeniden bekler.
- `ensure_daily_note(p_date, p_body)`: günün notunu yoksa şablonla yazar, id döner.
- pgTAP `supabase/tests/note_center.test.sql` (35).

Web:

- `/notes` (kenar çubuğunda "Notlar"): arama (Türkçe harf/büyük-küçük farksız, `#etiket` de), görünümler (tümü, yıldızlı, günlük, bağlantısız, arşiv), türler, dersler, etiketler, sıralama, son 7 günün günlük not şeridi, "Bugünün notu" (04:00 kuralı), şablonla "Yeni not" (Boş, Ders notu, Kavram, Feynman kağıdı, Soru çözümü, Laboratuvar raporu). `pages/notes`.
- `/notes/:id`: okuma görünümü (`features/note-links` › `NoteReader`): bağlantılar, üzerine gelince önizleme, hayalet bağlantıya tıklayınca not yazılır, konu/görev çipleri, Obsidian callout'ları (`> [!ipucu]`, `-` ile kapalı açılır blok), başlıkların bölümünü katlama, `\ce{}` (mhchem). Yanda: Ana hatlar, Bağlantılar (geri bağlantılar + satırları, bağlantısız bahsetmeler + "Bağla"/"Tümünü bağla", giden bağlantılar + "Yaz"), Asistan, Bilgiler. Tür seçici, etiket düzenleyici, günlük notta önceki/sonraki gün.
- Editör `features/note-editor` (CodeMirror 6, yalnızca yazarken yüklenir): `[[` menüsü (notlar, konular, dersler, sınavlar, görevler, hata defteri, dosyalar; olmayan başlık da yazılabilir), `/` blok menüsü, kısayollar (Ctrl+B/I/E/M/K, Ctrl+Shift+K bağlantı, Ctrl+Alt+1-3 başlık, Ctrl+Enter yapılacak), Enter liste işaretini sürdürür, Ctrl+tık bağlantıyı açar, konu bağlantısının id'si imleç dışındayken "konu" çipiyle gizlenir. Otomatik kayıt (1,5 sn duraklama, sekme gizlenince, editör kapanınca) + sunucuya ulaşana kadar `localStorage` taslağı (`tekrar.note-draft.<id>`), açılışta "Geri getir".
- Asistan: notun metni modele giderken `[[topic:<id>|Ad]]` → "Ad" (`readableNoteText`), kuralda `[[…]]` ve callout'lar anlatıldı.

### 2. aşama — Asistan ve çalışma döngüsü (2026-11-01)

Migration `20261101000200_note_versions.sql`; yeni Edge Function `note-coach`.

1. **Sürüm geçmişi:** `note_snapshots` (notun tetikleyicisi yazar; yazarken en çok 10 dakikada bir, ad değişikliğinin başka notlardaki yeniden yazımı, geri yükleme, kabul edilen asistan düzeltmesi ve görev çıkarma her zaman; not başına son 50; boş not sürüm bırakmaz). `restore_note_snapshot(id)`, `write_note_body(id, body, 'assistant'|'tasks')`. Neden: işlemin `tekrar.note_change` ayarı. Web: `features/note-history` › "Sürümler" (fark + önizleme + geri yükle; editör açıkken metni alır, `useNoteAutosave().adopt`). pgTAP `note_versions.test.sql` (20).
2. **Asistan bağlamı:** "📋 Durumu gönder" açıkken NOTES dizini (başlık · tür · etiket · yer · son değişiklik, gövde yok; `snapshot.noteIndex`), adım alanı `noteReads` → araç `read_note` (`assistant-chat/tools/notes.ts`; uzun not başlık başlık kırpılır, `assistant-chat/notes.ts`). `@` menüsünde Notlar grubu.
3. **Asistandan nota:** `answerAsNote` atıfları bağlantıya çevirir (`[K4]` → `[[topic:<id>|Ad]]`, ek → `[[file:…]]`, not → `[[Başlık]]`). Tuvalde "Nota aktar" (Dosyalar sekmesi: belge/araştırma; Feynman sekmesi: Feynman kağıdı, `widgets/assistant-canvas/model/toNote.ts`). **Feynman kontrolcüsü:** `note-coach` (`review`): not blok blok (B1, B2…, `_shared/domain/note-blocks.ts`), satır bağlantıları `[[L1|Ad]]` olarak maskelenip geri konur; web `features/note-review` öneriyi fark olarak gösterir, onaylananlar `applyReview` + `write_note_body(…,'assistant')`. Hız sınırı `note_coach` (40/saat).
4. **Çalışma döngüsü:** görev sayfasında `widgets/study-notes` › `StudyNoteCard` (Concepts → kavram notu, Feynman → Feynman kağıdı, öğrenme kartı → ikisi; yoksa şablondan, görevin üstüne yazılır). Konu ve görev sayfalarında `MentioningNotes` ("Bu konudan bahseden notlar", `notesLinkingRow`).
5. **Günlük not:** `DailyNoteSummary` (biten/açık görev, çalışılan dakika, kartlar; hesaplanır). "Değerlendirmeye gönder" notu değerlendirme taslağına ekler (`prefillCheckin`, `checkinTextOf`) ve Değerlendirme sayfasını açar — öğrenci gönderir. "Satırlardan görev çıkar": `- [ ] … @yarın ~45dk` (`findTaskLines`, `readDay`), önizleme (konu tahmini `guessTopic`, gün, etiket, dakika), görevler app-chosen id ile (`taskRepository.createMany`), satır `[[task:<id>|…]]` olur (`write_note_body(…,'tasks')`).
6. **Kendini sınama:** `{{gizli}}` okuma görünümünde bulanık, tıklayınca açılır (`_shared/domain/note-cloze.ts`, `withClozes`, `ClozeBlank`); "Boşlukların hepsini göster"; "Boşluklardan kart yap" (blok başına bir boşluk kartı, `{{c1::…}}`). Seçili metin → "Karta çevir" / "Hata defterine gönder" (`features/note-selftest`; konu başına en çok 3 açık, aynı cümle iki kez açık olmaz).
7. **Gömme:** `![[Not]]`, `![[Not#Başlık]]`, `![[Not#^abc]]` satırında yalnızsa canlı gömülür (derinlik 3, döngü durur; `NoteReader` › `NoteEmbed`). Blok kimliği `^abc` okuma görünümünde gizli (`hideBlockIds`). Editör: `[[Not#` başlık/blok önerir; `/` menüsünde "Gizli boşluk", "Blok kimliği", "Not göm".

### 3. aşama — Görünümler, görsel araçlar, gezinme (2026-11-01)

Migration `20261101000300_note_views.sql`; yeni paketler (yalnızca gerektiğinde yüklenir): `highlight.js@11.12.0`, `mermaid@12.2.0`, `pdfjs-dist@6.4.299`.

1. **Bilgi grafiği:** `/notes/graph` (`features/note-graph`, kütüphanesiz kuvvet yerleşimi): notlar + konular + dersler, derse/etikete/türe göre renk, süzgeçler, `?focus=` ile yerel grafik; not sayfasında "Yerel grafik" (derinlik 1–2).
2. **Özellikler ve görünümler:** `notes.properties` (düz JSON: durum, güven 1–5, tarih, kaynak + öğrencinin alanları), not sayfasında özellik düzenleyici; Notlar'da Liste · Tablo · Pano (sürükle-bırak ile durum/tür) · Galeri · Takvim, çok katmanlı süzgeçler (`f`), kayıtlı görünümler (`note_views`), öğrencinin şablonları (`note_templates`, "Şablon olarak kaydet").
3. **Komut paleti ve Omnisearch:** her ekranda Ctrl/⌘+K (`widgets/command-palette`), `search_everything()` (notlar ve metinleri, görevler, konular, dersler, sınavlar, dosyalar ve metinleri); üst çubukta "Ara".
4. **Bölünmüş ekran ve odak:** `?yan=` ile iki not yan yana (yanındaki de yazılabilir; Kavram ↔ Feynman), `?zen=1` odak modu + daktilo kaydırma + açık oturum sayacı.
5. **Canlı önizleme:** CodeMirror'da Obsidian Live Preview (`livePreview.ts`; açık/kapalı tarayıcıya göre hatırlanır), okuma görünümünde highlight.js ile kod renklendirme ve Mermaid diyagramları.
6. **PDF ve çizim:** `?pdf=<dosya>&s=<sayfa>` ile Dosyalar'daki PDF solda (pdf.js metin katmanı), seçilen metin `> …\n> — [[file:<id>#s=12|Ad s. 12]]` alıntısı olur; o bağlantı PDF'i notun yanında o sayfada açar. Eskiz bloğu (çizim → PNG eki → `![[file:…]]`, isteğe bağlı `file-text` OCR). Sonsuz beyaz tahta: `kind = 'canvas'`, gövdesi JSON Canvas (`features/note-canvas`; kart, not kartı `![[Not]]`, bağlantı kartı, grup, oklar, renkler, geri al).
7. **Sürükle-bırak:** editörde blok tutamağı (⋮⋮) ile blokları taşıma (`blockDrag.ts`), Alt+↑/↓ satır taşıma.

Doğrulama: web 492 test, pgTAP `note_views` (15) + `note_versions` (20), Deno `_shared` 298 + `assistant-chat` 107 + `note-coach` 2, tarayıcı 29/29 (localstack).

**Bütün aşamalar bitti.** Bu dosyanın kuralı gereği silinebilir (kullanıcıya sorulacak); sunulan ek öneriler `docs/bekleyen-oneriler.md`'de.

## Kullanıcıya sunulan ek öneriler (onay bekliyor)

- Sınav öncesi "kopya kağıdı": bir dersin notlarındaki `> [!formul]` / `> [!sinav]` kutularını tek PDF'te toplamak (mevcut MathJax PDF hattı).
- Notlarda aralıklı okuma: güveni düşük ya da uzun süredir açılmamış, yaklaşan sınavın konularına bağlı notlar Bugün'de "göz at" satırı.
- Boşluk dedektörü: müfredatta notu olmayan konular, hiçbir yere bağlanmayan notlar — haftalık özette.
- Obsidian kasası içe/dışa aktarma (Markdown + `[[bağlantılar]]` + frontmatter'da tür/etiket).
- Hata defteri maddesinden "Notunu yaz": `[[mistake:<id>]]` bağlı kavram notu.
