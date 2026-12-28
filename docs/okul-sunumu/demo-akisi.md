# 5 dakikalık demo akışı

Demo, [demo-kurulumu.md](demo-kurulumu.md)'deki ayrı projede, `deniz.makine@tekrar.test` hesabıyla
yapılır. Deniz hayali bir makine mühendisliği öğrencisi: dört dersi, iki hafta içinde başlayan
finalleri ve son bir haftanın çalışma geçmişi var.

Süreler kabaca. Asıl amaç, dinleyenin beş dakikada şu üç şeyi görmesi: Rondelet bir öğrencinin
dönemini düzene sokuyor, öğrencinin verisi güvende, okulun desteği neye yarayacak belli.

## Başlamadan önce (sunum günü)

- [ ] Web uygulaması `npm run dev` ile açık, Deniz'in hesabıyla giriş yapılmış, **Bugün** sayfası ekranda.
- [ ] Ayrı bir sekmede kayıt sayfası (çıkış yapılmış bir gizli pencere) hazır.
- [ ] [`ornek-izlence.pdf`](ornek-izlence.pdf) masaüstünde.
- [ ] Ekran kaydı yedeği ayrı bir pencerede açılmaya hazır.
- [ ] Bildirimler kapalı, tarayıcıda yalnızca demo sekmeleri açık.
- [ ] Projeksiyonda yazılar okunuyor mu? Tarayıcı yakınlaştırmasını %125 yap.

## Akış

### 1. Sorun (0:00–0:45)

Ekranda: **Bugün** sayfası.

> "Dönemde beş-altı dersimiz var. Her dersin izlencesi, ara sınavı, quiz'i ayrı yerlerde. Neyi ne
> zaman çalışacağımızı her hafta kafamızda yeniden hesaplıyoruz, bir gün kaçınca da plan dağılıyor.
> Rondelet bu hesabı bizim yerimize yapıyor. Bu Deniz, hayali bir makine öğrencisi. Bugün yapacakları
> burada, dünden kalan bir görevi de var."

### 2. İzlenceden plana (0:45–1:45)

1. **Ayarlar**'a git, izlence yükleme kartında [`ornek-izlence.pdf`](ornek-izlence.pdf)'i seç.
2. İşlem sürerken konuş:
   > "Dersin PDF izlencesini yüklüyorum. Haftalık konuları ve sınav tarihlerini kendisi çıkarıyor."
3. Sonuç gelince **Dersler**'e geç, yeni dersin (ME 250 Fluid Mechanics) konularını ve sınavlarını göster.

İzlence okuma yapay zekâyla çalışır ve 20–60 saniye sürebilir. Bir dakikayı geçerse bekleme:
"Bunu birazdan göstereceğim" de ve 3. adıma geç.

### 3. Haftalık plan ve akşam değerlendirmesi (1:45–2:45)

1. **Hafta** sayfasında **Asistanla planla**'ya bas. Plan önce önizleme olarak gelir.
   > "Plan hemen uygulanmıyor, önce ne değişeceğini gösteriyor. Onaylarsam uygulanıyor."
2. **Uygula**'ya bas.
3. **Günlük değerlendirme**'ye git ve şunu yaz:
   > Dynamics'ten 10 soru çözdüm, 7'si doğruydu. Termodinamik ödevine vakit kalmadı, yarına kaydır.
4. Gönder. Sonuç sayfasında Rondelet'in anladıklarını ve plana yaptıklarını göster.

### 4. Dış yapay zekâ (2:45–3:45)

Demo projesinde Claude bağlantısı kuruluysa: Claude'da "Bu haftaki finallerime göre planımı
gözden geçir" yaz, sonra Rondelet'te **Dış Asistan** sayfasını aç.

> "Öğrenci kendi Claude veya ChatGPT üyeliğini bağlayabiliyor. Yapay zekânın her adımı burada
> okunur bir kayıt olarak görünüyor. Plana dokunacaksa onay bekliyor; öğrenci onaylamadan hiçbir
> şey değişmiyor."

Bağlantı kurulu değilse ya da yapay zekâ yanıt vermezse bu adımı ekran kaydından göster.

### 5. Güvenlik ve kişisel veriler (3:45–4:30)

1. **Ayarlar**'da yapay zekâ anahtarı kartını göster.
   > "Her öğrenci kendi anahtarını ya da üyeliğini kullanıyor. Yapay zekâ maliyeti ne okula ne bize
   > yansıyor. Anahtar sunucuda şifreli duruyor."
2. **Verilerim** kartını göster: verimi indir, hesabımı sil.
   > "Öğrenci bütün verisini indirebiliyor, hesabını kendisi silebiliyor. Her öğrenci yalnızca kendi
   > verisini görebiliyor; bu her değişiklikte otomatik testlerle denetleniyor."
3. İsteğe bağlı, gizli pencerede `ornek@gmail.com` ile kayıt dene: "Kayıt şimdilik yalnızca okul
   e-postasıyla açık." uyarısı çıkar.

### 6. İstekler (4:30–5:00)

Ekranı kapat ya da [tanitim.md](tanitim.md)'deki istekler tablosunu göster.

> "Rondelet açık kaynak ve ücretsiz. Okuldan üç şey istiyoruz: sunucu ve yedekleme için altyapı,
> küçük bir yıllık bütçe ve kodu inceleyecek bir yazılım mentoru. Bir de aydınlatma metnimizi
> okulun KVKK biriminin incelemesini, ve sitenin benim kişisel adresimden çıkıp okulun alan adı
> altında, okulun sunucusunda yayınlanmasını."

## İşler ters giderse

| Ne olursa | Ne yap |
|---|---|
| İnternet yok ya da çok yavaş | Ekran kaydına geç. Kaydı baştan sona akışla aynı sırada al. |
| İzlence okuma bir dakikayı geçti | Bekleme, 3. adıma geç. Sona doğru **Dersler**'e dönüp göster. |
| Plan önizlemesi hata verdi | "Yapay zekâ sağlayıcısı şu an yanıt vermiyor" de, kayıttan göster. Bu da gerçek bir durum: Rondelet hata olunca hiçbir şeyi değiştirmiyor. |
| Giriş yapılamıyor | Demo şifresini kontrol et. Olmadıysa `okul-demo.sql`'i yeniden çalıştır. |
| "Bugün" sayfasında görev yok | Betik sunumdan önceki gün yeniden çalıştırılmamış. SQL Editor'de yeniden çalıştır (birkaç saniye sürer). |

## Sık sorulabilecek sorular

**Okula maliyeti ne?** Yapay zekâ maliyeti her öğrencinin kendi üyeliğinden çıkıyor. Okula düşen
sunucu, yedekleme ve e-posta gönderimi. Supabase'in ücretli planı ayda 25 dolardan başlıyor
(Aralık 2026 fiyatı, supabase.com/pricing).

**Öğrencilerin verisi nerede duruyor?** Supabase'in [bölge] sunucusunda. Yapay zekâ çağrıları
öğrencinin seçtiği sağlayıcıya gidiyor; çoğu ABD'de. Bunun aydınlatma metninde nasıl anlatılacağını
KVKK biriminizle netleştirmek istiyoruz.

**Bir öğrenci diğerinin verisini görebilir mi?** Hayır. Veritabanı her satırı sahibine kilitliyor
ve bunu, iki hayali öğrenciyle yüzlerce maddelik bir test her değişiklikte yeniden deniyor.

**Sen mezun olunca ne olacak?** Kod açık kaynak ve AGPL lisanslı. Okulun ya da başka öğrencilerin
devralması için her şey açık. Mentor desteği istememizin bir sebebi de bu.

**Neden AGPL?** Rondelet'i alıp geliştiren herkes, değiştirdiği kodu da açık tutmak zorunda.
Okulda yapılan her geliştirme tüm öğrencilere geri dönsün istiyoruz.

**Yazılımcı değilsen bunu nasıl yaptın?** [Kendi cevabın: örneğin yapay zekâ araçlarıyla nasıl
çalıştığın, kodu nasıl test ettiğin.]

**Telefon uygulaması var mı?** Pilot web uygulamasıyla başlıyor. Telefon uygulaması sonraki aşamada.
