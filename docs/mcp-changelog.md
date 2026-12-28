# Tekrar MCP Yetkinlikleri · Değişiklik Notu

Bu belge, `Tekrar MCP · Yeni yetkinlikler teknik şartnamesi` (4 Aralık 2026) kapsamındaki Faz 1a–4b çalışmalarının nihai durumunu, öğrencinin ve tasarım incelemesinin kararlarını, dağıtım sırasını, Google Cloud adımlarını, canlı duman testini ve Claude tarafında güncellenecek sabah bakımı talimatını özetler.

---

## 1. Madde Bazında Durum Özeti

### Ortak Kurallar (K1–K11)

| Kural | Durum | Özet / Uygulama Notu |
| --- | --- | --- |
| **K1** Adlandırma ve açıklama | **Bitti** | Tüm yeni araçlar `snake_case` + `camelCase` parametre, İngilizce şema/açıklama, Türkçe kullanıcı mesajı; `mcp-server/guide.ts` güncel. |
| **K2** Kalıcı handle'lar | **Bitti** | Ham UUID kabul edilmez (yalnız `save_document` geçiş dönemi için uyarı loglayarak eski UUID'yi kabul eder). Yeni kalıcı ön ekler: `A` deneme, `O` örüntü, `B` ders programı bloğu, `Y` öğrenci sorusu (`Q` geçmiş sınav sorularında zaten kullanıldığı için). |
| **K3** Yazma kapalı (`WRITE_DISABLED`) | **Bitti** | `can_write = false` iken tüm yazan araçlar `WRITE_DISABLED` ile reddedilir; salt okunur kipler (`dry_run`, `list:true`, `action:"status"`, `action:"get"`, `content` olmadan brief) açık kalır. |
| **Bölüm kapalı** (`MODULE_CLOSED`, 29 Aralık 2026) | **Bitti** | Öğrencinin Ayarlar'da kapattığı bölümün araçları (`mcp-server/modules.ts`) hiçbir şey okumadan ve yazmadan “bu bölüm kapalı, şuradan açılır” cevabını verir; `retryable: false`. Dış Asistan bölümü kapalıysa bütün araçlar böyle cevap verir; bağlantı durur, bölüm açılınca yeniden çalışır. |
| **Çalışma düzeni** (29 Aralık 2026) | **Bitti** | `get_state` öğrencinin düzenini söyler (özgün döngü dışındaysa `STUDY STYLE` satırı); `change_tasks` ve `preview_plan` adımları, adları ve ilk tekrarı o düzene göre kurar. Araçların parametreleri değişmedi. |
| **Tek kayıt** (28 Aralık 2026) | **Bitti** | Bir yapay zekânın bütün sohbetleri Tekrar'da tek kayda yazılır; her sohbet yeni bir kayıt açmaz (yalnız okuyan sohbetler de açıyordu). Kayıt 200 mesajda, arşivlenince ya da silinince yenilenir; devredilen soru kendi sohbetinde kalır. Araçların parametreleri ve cevapları değişmedi; cevaptaki “adım adım” bağlantısı artık `&oturum=` ile o sohbeti gösterir. |
| **Ad: Rondelet** (28 Aralık 2026) | **Bitti** | Rehber, araç açıklamaları ve başlıkları uygulamaya Rondelet der. Sunucunun adı (`tekrar`), adresi, `tekrar://` kaynakları, araç adları ve parametreleri, “Tekrar devri” kodu değişmedi: kurulmuş bağlantılar olduğu gibi çalışır. Google Takvim'de yeni açılan takvimin adı “Rondelet”tir; var olan “Tekrar” takvimi adını korur. |
| **K4** Geri alınabilirlik | **Bitti** | Görev/plan/sınav/konu/ders yazmaları tek değişiklik seti ve kart referansı döner (`press_card_button undo`). MAS tarafı ayrı `mas_undo_batches` + `revert_mas_change_set` ile cam duvarı koruyarak geri alınır. |
| **K5** `apply \| propose \| dry_run` | **Bitti** | Plan ve görev değiştiren araçların tümünde `dry_run` yazmaz ve kart üretmez; `apply` ile aynı `TaskDiff[]` listesini döner. |
| **K6** Yapılandırılmış hata biçimi | **Bitti** | `mcp-server/errors.ts`: `{ ok: false, error: { code, message, details?, retryable } }`; sessiz başarısızlık yok (`EMPTY_PLAN` + nedenler). |
| **K7** Kalem kalem sonuç | **Bitti** | Dizi alan her araç her kalem için `ItemResult` (`applied \| skipped \| rejected` + Türkçe neden) döner. |
| **K8** Tekrarlanabilirlik (`requestId`) | **Bitti** | `mcp_idempotency_keys` tablosuyla aynı `requestId` ikinci kez gelirse tekrar yazmadan ilk sonucu döner. |
| **K9** Aktör (`begin_session`) | **Bitti** | `begin_session({ kind: "chat" \| "scheduled", label? })`; yazmalar `student \| claude_chat \| claude_scheduled \| tekrar_assistant \| system` aktörüyle loglanır. |
| **K10** Geriye uyumluluk | **Bitti** | Yeni parametrelerin tamamı opsiyonel; kasıtlı değişen tek varsayılan öğrenci kararıyla `2.6 keepLoop = true`. |
| **K11** Tarih kuralı (`AMBIGUOUS_DATE`) | **Bitti** | `mcp-server/dates.ts`: `date` (`YYYY-MM-DD`) veya `daysAhead` (ikisi birden verilirse `AMBIGUOUS_DATE`), saat dilimi `Europe/Istanbul`. |

### Bölüm 1 · En Çok İstenenler

| Madde | Durum | Özet / Mimari Not |
| --- | --- | --- |
| **1.1** `record_task_results` & `checkin` | **Bitti** | `mode: apply\|propose\|dry_run`, düşük skorda (`< 0.6`) `tasks.score_passed = false` + kısa SM-2 aralığı, `TASK_IS_GROUP` koruması, `logTime` aynı gün kronometre çakışma kontrolü + `daily_log_focus_sessions` geri alma, `create_quiz(task)` bitince görevi kapatır. |
| **1.2** `manage_exams` | **Bitti** | `exam_kind` içine `lab_exam`, `exams` sütunları (`duration_minutes`, `location`, `format`, `point_table`), `DUPLICATE_EXAM`, `shiftPrepWork`, `noNewTopicBeforeExam` uyarısı, silmede görev bağını koparıp geri alınabilir değişiklik seti + Google Takvim kirli işareti. |
| **1.3** `daily_note` | **Kısmen zaten vardı → genişletildi** | `ensure_daily_note` veritabanında tüm tarihleri zaten açıyordu; MCP `daily_note` (`get\|create\|replace\|append\|set_section`), `planCheck` uyarısı, ortak şablon (`_shared/domain/daily-note.ts`) ve web `DailyStrip` tarih seçicisi eklendi. |
| **1.4** `render_document` & `upload_file` | **Bitti** | Mevcut Deno DejaVu + MathJax PDF hattı kullanıldı; `format:"latex"` için saf-TS `latex-subset.ts` (desteklenmeyen makroda satır numaralı `RENDER_FAILED`), `upload_file` 1.5 MB sınırı (`FILE_TOO_LARGE`) ve `scan:true` arka plan OCR. |
| **1.5** Kalıcı handle'lar | **Bitti** | Öğrenci kararıyla MAS biçimi (`<HARF><8hex>`, ör. `Tb3f91a2c`, `Z<8hex>`); silinen kayıtlar `deleted_code_tombstones` ile `"silinmiş"` uyarılı `NOT_FOUND` verir. |
| **1.6** `agent_files_*` + `tekrar-sync` | **Bitti** | `agent_files` + sürümler (silme yok, yalnız arşiv, `ifVersion` → `VERSION_CONFLICT`), kişisel jetonlu `agent-sync` Edge Function (`verify_jwt = false`), `automation/tekrar-sync/` (baştan iki yönlü Python 3 istemci + `systemd --user` 10 dk + `0600` izin denetimi + çakışma kopyası) ve web Ayarlar jeton kartı. |

### Bölüm 2 · `change_tasks` ve Planlama Motorunun Güvenilirliği

| Madde | Durum | Özet / Mimari Not |
| --- | --- | --- |
| **2.1** Yan etkilerle tam `TaskDiff[]` | **Bitti** | `PlannedMove.cause/reason` ve kesintisiz `buildTaskDiff` tüm görev/plan araçlarında ve `press_card_button` apply/undo'da döner. |
| **2.2** Kalem kalem sonuç (`ItemResult[]`) | **Bitti** | Tavanlar yükseltildi (`48/60/30`), sessiz düşürme kaldırıldı; MCP `addWork` için `includePrerequisites` varsayılanı `false` (KARARLAR #8). |
| **2.3** Sabitleme (`tasks.pinned`) | **Bitti** | `change_tasks({ pins })`, 12 otomatik süreçte sabitleme koruması, `get_state`'te `pinned` etiketi, web kart/detay raptiye düğmesi. |
| **2.4** `mode: "dry_run"` | **Bitti** | Plan ve görev değiştiren her araçta; DB'ye dokunmaz, kart üretmez, `apply` ile birebir fark listesi verir. |
| **2.5** Açık hata mesajları & kısmi grup silme (R7/R8) | **Bitti** | `apply_daily_checkin` §6 sıralı ifadelere ayrıldı (`SQLSTATE 27000` ve tamamlanmış alt adımın bozulması giderildi); boş plan `EMPTY_PLAN` döner. |
| **2.6** Döngüyü sıfırlamadan silme (`keepLoop`, `suppressUntil`) | **Bitti** | Varsayılan `keepLoop = true`; `topics.loop_preserved_steps`, `loop_skipped_steps`, `review_suppressed_until` ile konu "başlanmadı"ya düşmez ve tekrar bastırılır. |
| **2.7** Döngüsü bitmiş konuya ek çalışma | **Bitti** | `tasks.is_extra = true`: bitmiş döngüde `addWork` sessizce atlanmaz, döngüyü açmadan ek görev üretir. |
| **2.8** `courseHolds` dağılımı ve `noNewTopicBeforeExam` | **Bitti** | `day-clearance.ts` dengeli dağıtım (kapasite aşımını önler); `noNewTopicBeforeExam` artık `change_tasks` ve `daily-checkin` motorunda da değerlendirilip uyarı verir. |
| **2.9** `taskEdits` ve `customWork` | **Bitti** | KARARLAR #1: `tasks.topic_id` `NOT NULL` korundu; gizli ders geneli konu (`topics.is_general`, `course_general_topic` RPC) eklendi. Okul radarı `lms-sync` başlık benzerliği `≥ 0.75` + `±2 gün` ile çift ödev açmaz. |
| **2.10** `manage_topics` & `manage_courses` | **Bitti** | `courses.archived_at`, `topics.chapter`, `topics.not_covered`, `merge_topics` (11 alt tabloyu atomik taşır), `undo_batches` geri alma, web "İşlenmedi" rozeti ve arşiv geri alma. |

### Bölüm 3 · Puanlama ve Hata Takibi

| Madde | Durum | Özet / Mimari Not |
| --- | --- | --- |
| **3.1** Yapılandırılmış deneme & `read_document` | **Bitti** | `questions[]` (`points`, `rubric`, `pattern`), `attachments.structured_doc`, `read_document(Z… \| E…)`, PDF'te cevap anahtarı daima en sonda. |
| **3.2** BOOX düzeni | **Bitti** | `profiles.boox_page_size` (`A4` varsayılan \| `A5` \| `Letter`), `layout:"boox"` soru başına tek sayfa + çözüm boşluğu + ayrı cevap anahtarı, web Ayarlar seçicisi. |
| **3.3** `record_attempt` (`A<8hex>`) | **Bitti** | `study_attempts` + `study_attempt_items`, sunucu toplamı (`out_of_scope` maksimumdan düşer, `blank` hata sayılmaz), `exams.point_table` varsayılanı, `read_telemetry(view:"attempts")` ve `weak_spots` etiket özeti (`C/M/S/T/A`). |
| **3.4** Hata defteri öneri modu, sayaç & `list_mistakes` | **Bitti** | `topic_mistakes` (`tags`, `occurrences`, `reopened_count`, `last_seen_at`), `mistake_evidences`, kapalı kayda kanıtla yeniden açılma, `similar` uyarısı, `mode:"propose"` onay kartı (`mistake_proposals`), web `MistakesTab` rozetleri. |
| **3.5** Örüntü kâğıtları (`manage_patterns`, `list_patterns`, `export_pattern_sheet`) | **Bitti** | `topic_patterns` (`O<8hex>`), `Formullu` ve formülsüz `Adimlar` PDF/MD çıktısı, quiz ve denemelerde `pattern` etiketi, `read_telemetry(view:"patterns")` `x/y` dökümü. |
| **3.6** Görüntülü `read_file` & `scan_file` | **Bitti** | MCP `image` blok desteği (çağrı başı ≤ 6 sayfa, 1600 px). Üç katman (KARARLAR #5): doğrudan görüntüler, taranmış PDF XObject akışları, vektörel PDF'lerde web `pdf.js` önizleme önbelleği (ilk 30 sayfa; yoksa metin + `IMAGE_UNAVAILABLE_FOR_VECTOR_PDF`). |
| **3.7** Geçmiş soru bankası (`tag_files`, `index_questions`, `list_past_questions`) | **Kısmen zaten vardı → genişletildi** | Mevcut `past_exam_papers`/`past_exam_questions` şeması (`Q` handle) `attachments.file_role/term/exam_kind` ve `pattern_id/summary` ile genişletildi; LLM'siz MCP dizinleme eklendi; `search` rol etiketi gösterir. |
| **3.8** Ders bazında hoca kriterleri (`set_course_rubric`) | **Bitti** | `courses.rubric_md` + `course_rubric_versions` (sunucu tarafı sürümleme); `get_state(about)` ve `read_telemetry(view:"course")` rubric'i döner. |

### Bölüm 4 · Konu Döngüsü

| Madde | Durum | Özet / Mimari Not |
| --- | --- | --- |
| **4.1** Konu brifingi (`set_topic_briefing`, `get_topic_briefing`) | **Bitti** | `topic_briefings` (tam 3 ön soru, opsiyonel cevaplar), web Konu sayfasında Konsept üstünde Brifing kartı, Feynman görevinde ön sorular, `feynman_review` `preQuestionCheck[]`. |
| **4.2** Feynman geçmişi | **Bitti** | `feynman_reviews` geçmiş tablosu, ikinci incelemede önceki `missing` listesi brief'e girer (`closedSinceLast` / `stillMissing`), sayfa fotoğrafları (`E…`) Feynman sekmesinde görünür, `read_telemetry(view:"feynman")`. |
| **4.3** Taslak kartlar (`manage_cards` `approve`/`edit`, `situation_action`) | **Bitti** | `situation_action` ("Durum → Eylem") kart türü, `card_versions`, FSRS alanları korunarak metin düzenleme, `claude_scheduled` aktörüyle taslak onaylama. |
| **4.4** Açık kitap sınav paketi (`compile_exam_pack`) | **Bitti** | İki geçişli PDF yerleşimi (sayfa 1 gerçek sayfa numaralı İçindekiler, her konu yeni sayfada, hata defterinden yalnız "Doğrusu" satırları, eksikler `sections[].missing` içinde raporlanıp paket yine üretilir). |

### Bölüm 5 · Zaman

| Madde | Durum | Özet / Mimari Not |
| --- | --- | --- |
| **5.1** Sabit ders programı (`manage_schedule`) & gün penceresi | **Kısmen zaten vardı → genişletildi** | Mevcut `class_sessions` + `ClassScheduleCard` genişletildi: `B<8hex>`, nullable `course_id`, `title`, `kind` (`lecture\|recitation\|lab\|training\|work\|other`), `attend`, `valid_from/until`, `class_session_exceptions`, `profiles.day_window_start/end` (varsayılan `08:00–22:00`, gece aşımı `02:30` destekli). Planlayıcılar ve `mas_get_day` yalnız `attend:true` iptalsiz blokları ve saatli MAS rutinlerini düşer. Eski "aynı ders aynı gün ve saatte bir kez" koruması dönem farkındalıklı olarak kaldı (`class_sessions_slot_period_key`: aynı ders yeni bir geçerlilik döneminde dönebilir, aynı dönemde iki kez olamaz). **Mobil uygulama** yalnız dersleri gösterir: derssiz bloklar (antrenman, iş) web'de ve MCP'de kalır (öğrencinin izniyle `src/entities/class-session/data/class-session.repository.ts`'te tek değişiklik; yoksa derssiz bir blok mobildeki Ders programı ekranını çökertirdi). |
| **5.2** Google Takvim eşitlemesi (`google-calendar-sync`, `calendar_sync`) | **Bitti** | Öğrenci kararıyla ayrı `"Tekrar"` takvimi ve `calendar.app.created` kapsamı (KARARLAR #6). Sınavlar (90 ve 30 dk bildirim, saat/süre/yer, davetli yok), ödev teslimleri ve opsiyonel ders programı; `extendedProperties.private.tekrarId` + SHA-256 içerik hash'i (kopya yok, tarih değişince tek `PATCH`, silinince `DELETE`). Yazmalarda DB kirli işareti + anlık arka plan sync + `pg_cron` 5 dk. Web Ayarlar kartı. |

### Bölüm 6 · Claude Yalnız Çalışırken

| Madde | Durum | Özet / Mimari Not |
| --- | --- | --- |
| **6.1** Değişiklik geçmişi (`changes_since`) | **Bitti** | `change_events` (90 gün saklama, 13 olay türü, MAS'a tetikleyici yok), `mcp_last_sessions` ile `"last_claude_session"` desteği. |
| **6.2** Bekleyen kartlar (`list_pending_cards`) | **Bitti** | Kilitli Karar #6: 1 saatlik `plan_expired` ve gün kilidi kaldırıldı (kartlar hiç düşmez, yaşları ve `plan_stale` uyarısı görünür). |
| **6.3** Asil'e soru bırakma (`ask_student`, `list_student_answers`) | **Bitti** | `student_questions` (`Y<8hex>`), `urgent:true` ve `push_tokens` varsa Expo Push, web Bugün sayfasında "Claude soruyor" kutusu + menü rozeti. |
| **6.4** Devir kuyruğu (`open_handoff`, `list_handoffs`, `update_handoff`) | **Bitti** | Kalıcı durum (`open\|claimed\|done`), aynı kod ikinci konuşmada `alreadyClaimedBy` uyarısıyla açılır, web'de "Claude yanıtladı" özeti görünür. |
| **6.5** Claude panosu (`set_board`, `get_board`) | **Bitti** | `claude_boards` + `claude_board_versions`, bölüm bazlı güncelleme, web Asistan sayfasında sabitlenmiş pano + Sürümler diff'i. |

### Bölüm 7 · Küçük İyileştirmeler

| Madde | Durum | Özet / Mimari Not |
| --- | --- | --- |
| **7.1** `edit_study_session` | **Bitti** | KARARLAR #2: Tablo RLS'i (dış YZ doğrudan `UPDATE`/`DELETE` yasağı) gevşetilmedi; beyaz listeli, silmesiz, her değişikliği `study_session_edits`'e yazan `SECURITY DEFINER` `public.edit_study_session` RPC'si açıldı. `list_study_sessions` `fs:<8hex>` / `ts:<8hex>` kodlarını verir. Kayıttaki aktör oturumdan çıkarılır: öğrencinin kendi web oturumu her zaman `student` yazılır, yalnız dış YZ oturumu `claude_chat` / `claude_scheduled` diyebilir. "Az önce" kaydedilmiş bir oturum uzatılırsa bitişi korunur, başlangıcı geri alınır (bitiş geleceğe kaymaz). |
| **7.2** MAS için geri alma | **Bitti** | `mas_change_tasks`, `mas_plan_goals`, `mas_manage_routines` öncesi snapshot'ı `mas_undo_batches`'e kaydeder ve `mas_change_set` kartı döner; `press_card_button undo` ve web kart düğmesi cam duvara uyumlu `revert_mas_change_set` RPC'sini çağırır (sıfır çalışma tablosu). Geri alma görüntüsünü yalnız MCP sunucusu (servis rolüyle) yazar; öğrencinin bu tabloya ekleme izni yoktur, yoksa sahte bir görüntüyle geri alma MAS korumalarını (ör. haftalık payların toplamı) atlatabilirdi. |
| **7.3** Seçmeli `get_state({ sections })` | **Bitti** | `calendar\|courses\|exams\|tasks\|topics\|mistakes\|rules\|notes\|memory\|files`: seçilmeyen bölümlerin veritabanı sorguları da atlanır. |
| **7.4** `set_quiz_settings` | **Bitti** | `profiles.quiz_settings` (`noSubParts`, `defaultQuestionCount`, `maxMinutes`, `language`); `create_quiz` ve `create_study_material` brief'ine otomatik eklenir; web Ayarlar kartı eklendi. |

### Kapsam Dışı / Ertelenen Maddeler

| Madde | Durum | Neden |
| --- | --- | --- |
| Plan vs. gerçekleşen karşılaştırma telemetrisi | **Kapsam dışı (ertelendi)** | Şartname Giriş bölümünde öğrenci tarafından bilinçli olarak kapsam dışı bırakıldı. |
| "Günün geri kalanını yeniden sırala" aracı | **Kapsam dışı (ertelendi)** | Şartname Giriş bölümünde kapsam dışı bırakıldı. |
| Moodle e-postalarından okul duyurusu okuma | **Kapsam dışı (ertelendi)** | Şartname Giriş bölümünde kapsam dışı bırakıldı. |
| Tam sunucu tarafı XeLaTeX derlemesi | **Ertelendi** | Edge Function ortamında XeLaTeX/Typst yok ve yeni bağımlılık yasak; `latex-subset.ts` ile yaygın akademik LaTeX desteklendi, tam XeLaTeX gerektiğinde PC'deki `automation/` hattı kullanılabilir. |

### Regresyon Senaryoları (R1–R18)

R1–R18 senaryolarının tamamı Faz 1a–3b entegrasyon testlerinde (`mcp-server/integration/faz1a…faz3b.integration.test.ts`) otomatikleştirilmiştir; Faz 4 kabul ölçütleri (5.1, 5.2 sahte Google sunucusu, 7.1–7.4, `WRITE_DISABLED`) `faz4.integration.test.ts` ve `supabase/tests/mcp_faz4.test.sql` ile doğrulanır.

---

## 2. Öğrencinin ve Tasarım İncelemesinin Kararları

1. **2.6 `keepLoop` varsayılanı:** `true` (silinen döngü adımı "atlandı" işlenir, konu başlanmadı durumuna dönmez).
2. **1.5 Kalıcı handle biçimi:** MAS biçimi (`<HARF><8hex>`, ör. `Tb3f91a2c`); `Q` geçmiş sınav sorularında olduğundan öğrenci soruları `Y<8hex>`, denemeler `A<8hex>`, örüntüler `O<8hex>`, ders programı blokları `B<8hex>`.
3. **1.6 `tekrar-sync` yönü ve konumu:** Baştan iki yönlü (`memory/**` ve `_Genel/**` çift yönlü, kütüphane PDF'leri Tekrar → Yerel), Python 3 standart kütüphanesiyle `automation/tekrar-sync/` altında.
4. **5.2 Google Takvim modeli (KARARLAR #6):** Ayrı `"Tekrar"` takvimi ve dar `https://www.googleapis.com/auth/calendar.app.created` kapsamı (ana takvime ve eski etkinliklere dokunmaz). Gmail radarıyla aynı OAuth istemci kimliği/sırrı ve mevcut `/mas` yönlendirme adresi kullanılır (`MasLayout` `state=gcal:...` gelince `/settings#google-takvim`'e yönlendirir); takvim yenileme jetonu Vault'ta ayrı (`gcal_refresh_<uid>`) tutulur.
5. **3.2 BOOX sayfa boyutu:** Varsayılan `A4`, profil ayarından `A5` / `Letter` seçilebilir.
6. **6.2 Bekleyen kartlar:** Süre aşımı kilidi yok (hiç düşmez), yaş ve `plan_stale` uyarısı görünür.
7. **6.3 Acil sorular:** `push_tokens` varsa Expo Push gönderilir, yoksa web rozeti gösterilir.
8. **2.9 Konusuz görev (KARARLAR #1):** `tasks.topic_id` `NOT NULL` kalır; her ders için tembel açılan gizli genel konu (`topics.is_general`, `course_general_topic` RPC).
9. **7.1 Çalışma kaydı düzenleme (KARARLAR #2):** Tablo RLS yasağı gevşemez; yalnızca loglu `SECURITY DEFINER` `public.edit_study_session` RPC'si ile beyaz listeli güncelleme yapılır, silme yoktur.

---

## 3. Dağıtım Sırası

1. **Veritabanı migration'ları** (`20261205000100` → `20261205000800`):
   - `20261205000100_mcp_infra.sql`
   - `20261205000200_exams_topics_courses_loop.sql`
   - `20261205000300_*` (kalıcı kod mezar taşı + `agent_files` + `agent_sync_*`)
   - `20261205000400_autonomous_claude.sql`
   - `20261205000500_scoring_mistakes_boox.sql`
   - `20261205000600_patterns_bank_loop_pack.sql`
   - `20261205000700_schedule_and_gcal.sql`
   - `20261205000800_study_edits_mas_undo_quiz_prefs.sql`
   - Komut: `npx supabase db push`
2. **Edge Function dağıtımı:**
   - `SUPABASE_YES=true npm run deploy:backend`
   - **Yeni fonksiyonlar:** `agent-sync` (`verify_jwt = false`) ve `google-calendar-sync` (`verify_jwt = true`).
   - **Güncellenen başlıca fonksiyonlar:** `mcp-server`, `assistant-chat`, `daily-checkin`, `generate-weekly-plan`, `lms-sync`, `focus-timer`, `file-text`.
   - `google-calendar-sync` için ortam değişkenleri: canlıda `GOOGLE_API_BASE_URL` / `GOOGLE_OAUTH_BASE_URL` **boş bırakılır** (gerçek Google adresleri kullanılır; bu değişkenler yalnız yerel/CI sahte Google testi içindir).
3. **5 dakikalık Google Takvim `pg_cron` bağlantısı (bir kez, `service_role` ile SQL Editor'da):**
   ```sql
   select public.configure_calendar_sync_cron(
     'https://<PROJE_REF>.supabase.co/functions/v1/google-calendar-sync',
     '<SUPABASE_SERVICE_ROLE_KEY>'
   );
   ```
   *(Job `google-calendar-sync`, `*/5 * * * *` programıyla `public.kick_off_calendar_sync()` çağırır; gizliler Vault'ta `gcal_sync_url` ve `gcal_sync_key` adlarıyla saklanır.)*
4. **Web uygulaması dağıtımı:** `/var/www/tekrar-web` (`cd web && npm run build`).
   - **Mobil uygulama:** ders programı ekranı artık yalnız dersleri okur. Telefona bu sürüm (`eas update` ya da yeni derleme) gitmeden web'de ya da MCP'de **derssiz blok (antrenman, iş) ekleme**; eski mobil sürüm böyle bir satırda Ders programı ekranında çöker.
5. **Yerelde `tekrar-sync` kurulumu:**
   - Web **Ayarlar → Notlar eşitlemesi** kartından jeton oluştur.
   - `python3 automation/tekrar-sync/tekrar_sync.py --setup --server-url https://<PROJE_REF>.supabase.co/functions/v1/agent-sync`
   - `python3 automation/tekrar-sync/tekrar_sync.py --once --dry-run`
   - `python3 automation/tekrar-sync/tekrar_sync.py --seed memory --verbose`
   - `automation/tekrar-sync/tekrar-sync.{service,timer}` dosyalarını `~/.config/systemd/user/` altına kopyalayıp `systemctl --user enable --now tekrar-sync.timer` ile etkinleştir.

---

## 4. Google Cloud Console'da Yapılacaklar (5.2 Google Takvim)

1. Gmail radarı için zaten kurulu olan Google Cloud projesini aç.
   - **Audience** sayfasında durum "Testing" ise **Publish app**'e bas. "Testing"de Google her izni 7 günde bir düşürür
     (takvim de Gmail radarı da durur). Yayında Google "doğrulanmamış uygulama" uyarısı gösterir; kendi projen olduğu için geçebilirsin.
   - Projeyi yeni açıyorsan kullanıcı türü olarak **Personal** da olur: yalnız projeyi açan Google hesabı bağlanabilir, uyarı ve
     7 gün sınırı yoktur. Bu seçim sonradan değişmez, eski bir proje de Personal'a çevrilemez.
     Kaynak: https://support.google.com/cloud/answer/15549945
   - Herkes kendi projesini kullanır (istemci hesaba özeldir). Sunucuya tek bir istemci (`GMAIL_CLIENT_ID`,
     `GMAIL_CLIENT_SECRET`) koyup herkese açmak istersen Personal olmaz: External ve yayında olmalı, doğrulanmamış bir
     uygulama ömrü boyunca en çok 100 yeni kişiye izin verebilir, fazlası Google'ın doğrulamasını ister.
2. **APIs & Services → Library** altında **Google Calendar API**'yi bulup **Enable** et.
3. **APIs & Services → OAuth consent screen → Data Access / Scopes** ekranında şu kapsamı ekle:
   - `https://www.googleapis.com/auth/calendar.app.created`
4. **Authorized redirect URIs** listesine **yeni adres eklemeye gerek yoktur**; Gmail radarı için kayıtlı olan `https://<web-alan-adin>/mas` adresi kullanılır (`ModuleGate`, `state` `gcal:` ile başladığında yönlendirmeyi otomatik olarak `/settings#google-takvim` sayfasına aktarır).
5. Rondelet web uygulamasında **Ayarlar → Google Takvim** kartına gelip **Google Takvim'i bağla** düğmesine bas, izin ver ve dilersen **Sabit ders programını da eşitle** anahtarını aç.

---

## 5. Canlı Ortam Duman Testi (Dağıtım Sonrası)

Dağıtım tamamlandıktan sonra Claude (veya bir MCP istemcisi) ile canlı hesapta şu salt okunur / yazmasız çağrıları doğrula:

1. `begin_session({ kind: "chat", label: "Canlı duman testi" })` — oturum aktörü ve `lastSession` bilgisi dönmeli.
2. `get_state({ sections: ["calendar", "exams"] })` — yalnızca `CALENDAR` ve `EXAMS` bölümleri gelmeli, kodlar kalıcı `S<8hex>` biçiminde olmalı.
3. `record_task_results({ mode: "dry_run", results: [{ task: "<açık bir T… kodu>", outcome: "done" }] })` — veritabanına yazmadan ve kart üretmeden `TaskDiff[]` dönmeli.
4. `daily_note({ daysAhead: 0, action: "get" })` — bugünün notunu (varsa) ve `planCheck` sonucunu salt okunur dönmeli.
5. `calendar_sync({ action: "status" })` — `"Tekrar"` takvimi bağlantı durumu ve son eşitleme bilgisini dönmeli.
6. `agent_files_list({})` — yüklenen `memory/` dosyalarını ve yerel `tekrar-sync` çalıştıktan sonra `lastLocalSync` zamanını göstermeli.

---

## 6. Sabah Bakımı Talimatı ve Claude Hafızasında Güncellenecekler

Şartname tamamlandıktan sonra **Claude tarafındaki** "Tekrar sabah bakımı" zamanlanmış görev talimatında ve `Notlar/memory/02_Tekrar_Uygulamasi.md` dosyasında şu güncellemeler yapılmalıdır:

- **Oturum başlangıcı:** İlk çağrı olarak `begin_session({ kind: "scheduled", label: "Tekrar sabah bakımı" })` ekle.
- **Durum ve değişiklik okuma:**
  - `changes_since({ since: "last_claude_session" })` ile öğrencinin son oturumdan beri uyguladığı/değiştirdiği her şeyi gör ("Uygula'ya basıldı mı?" belirsizliği bitti).
  - `list_pending_cards({})`, `list_student_answers({ status: "answered" })` ve `list_handoffs({ status: "open" })` ile bekleyen kartları, yanıtlanan soruları ve açık devirleri tara.
  - Tüm durumu çekmek yerine `get_state({ sections: [...] })` ile yalnız gereken bölümleri oku.
- **Yeni yetkinliklere geçiş:**
  - Görev sonuçları için `record_task_results` (`mode: "propose"` / `"apply"`), sınav düzeltmeleri için `manage_exams`, taslak kart onayları için `manage_cards({ approve })`, ders programı ve gün penceresi için `manage_schedule`, çalışma süresi düzeltmesi için `edit_study_session` kullan.
  - Günlük notu yalnız bugüne değil yarın ve haftanın ilerleyen günlerine de `daily_note` (`action: "set_section"`) ile yaz; `planCheck` uyarılarını kontrol et.
  - Sabah özetini her gün yeni `post_message` atmak yerine `set_board` ile sabitlenmiş Claude Panosu'na yaz; öğrencinin onay/karar bekleyen sorularını `ask_student` ile bırak.
  - Google Takvim'e Claude tarafından ayrıca etkinlik ekleme adımını **kaldır** — sınav, ödev ve (açıksa) ders programı Rondelet'in `google-calendar-sync` eşitlemesiyle en geç 5 dakika içinde `"Tekrar"` takvimine işlenir (`calendar_sync({ action: "status" })` ile sağlık kontrolü yeterli).
  - Bilgisayar kapalıyken de `memory/**` dosyalarını `agent_files_read` / `agent_files_write` / `agent_files_edit` ile oku ve güncelle; yeni PDF/belgeleri `render_document` veya `export_pattern_sheet` / `compile_exam_pack` ile doğrudan kütüphaneye bırak (`tekrar-sync` 10 dk içinde yerele indirir).
- **Eski kısıt notlarını temizle:** `memory/02_Tekrar_Uygulamasi.md` içindeki "sınav tarihi değiştirilemiyor", "günlük not yalnız bugüne", "handle'lar konuşmadan konuşmaya değişiyor", "taslak kart onaylanamıyor", "çalışma kaydı düzeltilemiyor" ve "MAS değişiklikleri geri alınamıyor" notlarını kaldır.
