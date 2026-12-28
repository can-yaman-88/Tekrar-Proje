# Not otomasyonu

El yazısı notları temize çeken (`main.py`) ve notlardan cevap anahtarlı sınav hazırlayan (`examiner_5.py`)
otomasyon, Rondelet web sitesine `sync.py` ile bağlıdır. Eskiden ilk yükleme Drive'a yapılıyordu; artık sitedeki
**Not otomasyonu** sayfasına yapılıyor.

```
Site (Not otomasyonu sayfası)                         Senin makinen / sunucun
──────────────────────────────                        ─────────────────────────────────────────
PDF yükle / sınav iste / prompt öner  ──► iş kuyruğu ──► sync.py ──► main.py      (not temizleme)
                                                              └──► examiner_5.py (sınav, prompt önerisi)
Dosyalar'da temiz PDF, .tex, canlı log ◄──────────────── sync.py (PDF, .tex, derleme logu, loglar)
```

- LaTeX derlemesi gerektiği için işler sitede değil, **senin makinende** çalışır. Makine kapalıysa işler sırada bekler.
- Temiz not ve sınav PDF'leri **Dosyalar**'a, seçtiğin ders/konu klasörüne düşer (kaynak: "Not otomasyonu").
  LaTeX kaynağı ve hatalı derlemenin logu işin yanında saklanır, sayfadan indirilir.
- Üç scriptin bütün logları sitedeki **Loglar** sekmesinde tek konsolda birleşir (ayrıca yerelde
  `logs/sync.log`, `logs/main.log`, `logs/examiner.log`).
- Temiz notun el yazısı yüklemesi iş bitince silinir (main.py'nin eski davranışı). Başarısız işte kaynak kalır,
  sayfadan **Tekrar dene** ile yeniden denenir (eski `watch_folder/failed/` yerine).

## Kurulum

1. Bu klasörü otomasyonun çalışacağı makineye kopyala (örn. sunucuda `/root/automation`).
2. Sistem paketleri: LaTeX (`texlive-full` ya da en azından lualatex + tikz/pgfplots), poppler
   (`pdftoppm`, `pdftotext`) ve `bubblewrap` (`sudo apt-get install bubblewrap`). bubblewrap, yapay zekânın
   yazdığı LaTeX'i ağsız bir kafeste derler; böylece belge `.env`'deki anahtarları ya da makinedeki dosyaları
   PDF'e basamaz (`latex_security.py`). bubblewrap yoksa derleme yine anahtarsız ortamda ve kısıtlı dosya
   erişimiyle çalışır, ama lualatex yerine xelatex kullanılır ve loglarda bir uyarı görünür.
3. Python paketleri, klasördeki bir sanal ortama (Ubuntu/Debian sistem Python'una doğrudan `pip install` izin vermez):
   `python3 -m venv venv && venv/bin/pip install -r requirements.txt` (gerekirse önce `apt install python3-venv`).
   PyQt6 yalnızca masaüstü arayüzü için gerekir.
4. Sitede **Not otomasyonu → Çalıştırıcı bağla**: makineye bir ad ver, verilen üç satırı `.env` dosyasına ekle.
   `.env.example`'a bak; `OPENROUTER_API_KEY` de orada olmalı.
5. Başlat: `venv/bin/python sync.py`. Sayfada "Çalıştırıcı açık" görünür.

Sürekli çalışsın diye servis olarak kurmak için `tekrar-otomasyon.service` dosyasındaki yolları düzelt:

```bash
sudo cp tekrar-otomasyon.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now tekrar-otomasyon
journalctl -u tekrar-otomasyon -f
```

Bir anahtarı aynı anda tek `sync.py` kullanabilir. İki makinede çalıştıracaksan her birine sitede ayrı
anahtar al. İkinci bir kopya aynı anahtarla başlarsa site onu reddeder.

## Kullanım

```bash
python sync.py              # sürekli çalışır: siteyi dinler, işleri yapar
python sync.py --once       # sıradaki işleri bitirir ve çıkar
python sync.py --check      # bağlantıyı ve gereksinimleri kontrol eder
python sync.py --drive      # eski Drive senkronizasyonunu da açar (rclone "otomasyon" remote'u)
python sync.py --no-folder  # watch_folder/'ı izleme
```

- **watch_folder/**: Buraya bırakılan PDF'ler siteye iş olarak gönderilir ve temize çekilir (Genel klasörüne).
  `main.py`'yi ayrıca çalıştırmana gerek yok.
- **Drive** (`--drive` ya da `.env`'de `DRIVE_SYNC=1`): Eskisi gibi Drive `Notlar/Giriş` → `watch_folder/`
  (oradan siteye), `TEX` → `tex/`, `Fişler` → `receipt-automation/receipts/`, `output/` `exams/`
  `multiple_exams/` → Drive `Notlar/Çıkış`. Drive açıkken çıktıların bir kopyası `output/` ve `exams/`'a da konur
  (`KEEP_LOCAL_COPIES`).
- **İptal**: Sırada bekleyen iş hemen iptal olur. Çalışan iş bir sonraki adımında durur; o an süren bir model
  çağrısı kesilmez.
- **Kapatma**: Ctrl+C (ya da systemd stop) çalışan iş bitince kapatır; ikinci Ctrl+C hemen kapatır ve işi sitede
  başarısız olarak işaretler.

Scriptler tek başına da eskisi gibi çalışır: `python main.py` (watch_folder izleme modu) ve
`python examiner_5.py` (masaüstü arayüzü). Site bağlantısı yalnızca `sync.py`'dedir.

## Sorun giderme

| Görülen | Ne yapmalı |
|---|---|
| `Çalıştırıcı bağlantısı geçersiz ya da kaldırılmış` | Sitede yeni anahtar al, `.env`'deki `TEKRAR_WORKER_TOKEN`'ı değiştir. |
| `Bu çalıştırıcı anahtarı şu anda başka bir sync.py tarafından kullanılıyor` | Diğer kopyayı kapat ya da bu makineye ayrı anahtar al. Önceki kopya yeni kapandıysa sync.py 45 saniyeye kadar bekler. |
| Kartta "Bu makine şunları yapamıyor" | Kartta yazan eksiği kur (LaTeX, poppler, API anahtarı, `pip install -r requirements.txt`). |
| `Yetersiz kredi (402)` | OpenRouter hesabına kredi yükle; işi sayfadan **Tekrar dene**. |
| `Dosya alanın (1 GB) dolu` | Dosyalar'dan eski dosyaları sil. |
| İş "Çalıştırıcıyla bağlantı koptu" ile başarısız | Makine 3 dakikadan uzun süre siteye ulaşamadı. sync.py açıkken **Tekrar dene**. |

Başarısız işlerin hata ayıklama klasörleri `temp/` altında 7 gün tutulur, sonra sync.py onları siler.

## Testler

```bash
python -m unittest discover -s tests
```
