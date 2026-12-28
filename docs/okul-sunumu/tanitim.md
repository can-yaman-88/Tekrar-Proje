# Rondelet: ÖzÜ öğrencileri için açık kaynak çalışma planlayıcısı

[Ad Soyad], Makine Mühendisliği, [sınıf] · [okul e-postası] · [tarih]

## Sorun

Bir mühendislik öğrencisinin dönemde 5–6 dersi, her dersin ayrı izlencesi, ara sınavı, ödevi ve
quiz'i var. Bunlar LMS'te, PDF'lerde ve e-postalarda dağınık duruyor. Öğrenci neyi ne zaman
çalışacağını her hafta yeniden kendisi hesaplıyor. Bir günü kaçırınca plan dağılıyor ve finale
yakın, yetişmeyen konular üst üste biniyor.

## Rondelet ne yapıyor

- **İzlenceden plana:** Dersin PDF izlencesini yüklersin. Haftalık konular ve sınav tarihleri
  kendiliğinden çıkar.
- **Haftalık plan:** Rondelet, sınavlara kalan süreye ve senin boş saatlerine göre görevleri günlere
  dağıtır. Plan önce önizleme olarak gelir, sen onaylarsan uygulanır.
- **Akşam değerlendirmesi:** Gün sonunda "bugün dinamikten 10 soru çözdüm, termo kaldı" gibi bir
  cümle yazarsın. Rondelet ne yaptığını anlar, planı buna göre kaydırır.
- **Aralıklı tekrar:** Çalıştığın konuları unutmadan önce yeniden önüne getirir. Hata defteri ve
  bilgi kartlarıyla zayıf konuları takip eder.
- **Dış yapay zekâ bağlantısı:** Öğrenci kendi Claude veya ChatGPT hesabını Rondelet'e bağlayabilir.
  Yapay zekânın yaptığı her adım "Dış Asistan" sayfasında okunur bir kayıt olarak görünür. Plana
  dokunan her değişiklik öğrencinin onayını bekler.

## Kimler, ne kadara

- İlk aşamada yalnızca ÖzÜ öğrencileri, okul e-postasıyla kayıt olur.
- Rondelet tamamen ücretsizdir ve açık kaynaktır (GNU AGPL-3.0). Kaynak kodu GitHub'da herkese açık.
- Yapay zekâ maliyeti okula da bize de yansımaz: her öğrenci kendi anahtarını veya zaten sahip
  olduğu yapay zekâ üyeliğini kullanır.
- AGPL lisansı sayesinde Rondelet'i alıp geliştiren herkes, yaptığı değişiklikleri de açık tutmak
  zorundadır. Okulda geliştirilen her şey tüm öğrencilere geri döner.

## Güvenlik ve kişisel veriler

- Veritabanındaki tabloların hepsinde satır düzeyinde güvenlik açıktır: her öğrenci yalnızca
  kendi verisini görebilir. Bu, her değişiklikte otomatik testlerle denetlenir.
- Öğrencinin yapay zekâ anahtarı sunucuda şifreli saklanır, tarayıcıya geri gönderilmez.
- Öğrenci bütün verisini tek dosya olarak indirebilir ve hesabını kendisi silebilir. Silince
  yüklediği dosyalar ve saklanan anahtarları da silinir.
- KVKK aydınlatma metni taslak olarak hazır. Okulun KVKK biriminin incelemesini istiyoruz.

## Bugün nerede

- Rondelet [Eylül 2026]'dan beri geliştiriliyor ve kendi derslerimde kullanıyorum. Pilot web
  uygulamasıyla başlıyor, telefon uygulaması sonraki aşamada gelecek.
- Çok kullanıcılı sürüm için gereken değişiklikler (okul e-postasıyla kayıt, öğrencinin kendi
  anahtarı, veri indirme ve hesap silme, açık kaynak lisansı) hazır ve inceleniyor.
- Hedef: [tarih] itibarıyla ÖzÜ öğrencilerine açık bir pilot.

## Okuldan istediklerimiz

| İstek | Neden | Somut karşılığı |
|---|---|---|
| Altyapı desteği | Ücretsiz sunucu kademesi bir hafta kullanılmazsa duruyor ve dosya alanı 1 GB ile sınırlı | Ücretli sunucu planı ya da okulun sunucusu, düzenli yedekleme, okul adına onay e-postası gönderimi |
| Yatırım desteği | Google doğrulaması, alan adı, telefon uygulaması mağaza hesapları | Yıllık [tutar] TL |
| Yazılım mentoru | Kodun güvenlik ve kalite incelemesi, katkı veren öğrencilere rehberlik | Ayda birkaç saat kod inceleyecek bir öğretim elemanı veya bilgi işlem uzmanı |
| Okul adresi ve barındırma | Web sitesi şu an benim kişisel alan adımda ve kendi sunucumda duruyor; okulun öğrencilerine önereceği bir araç için bu uygun değil | Okulun alan adı altında bir adres (ör. tekrar.ozyegin.edu.tr) ve web sitesinin okulun sunucusunda barındırılması |
| KVKK desteği | Aydınlatma metninin hukuken doğru olması | Okulun KVKK biriminin metni incelemesi |

Ben yazılımcı değilim, makine mühendisliği öğrencisiyim. Rondelet'i kendi ihtiyacım için yapay zekâ
yardımıyla geliştirdim. Mentor desteği, projenin benden bağımsız olarak güvenle yaşamasının ön
koşulu.

Kaynak kodu: https://github.com/can-yaman-88/Tekrar-Proje
