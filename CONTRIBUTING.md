# Tekrar'a katkı

Tekrar, öğrenciler için öğrencilerin geliştirdiği açık kaynak ve ücretsiz bir çalışma planlayıcısı. Bir hatayı düzeltmek,
bir metni iyileştirmek ya da yeni bir özellik eklemek istersen buradasın. Yazılımcı olman şart değil: hata bildirmek ve
fikir önermek de katkıdır.

## Nereden başlamalı

- **Hata ya da fikir:** GitHub'da bir *issue* aç. Ne yaptığını, ne beklediğini ve ne olduğunu yaz; ekran görüntüsü çok işe yarar.
- **Kod:** Küçük bir şeyle başla. Büyük bir değişiklik düşünüyorsan önce bir issue açıp konuşalım, emeğin boşa gitmesin.
- **Güvenlik açığı:** Herkese açık issue açma; [SECURITY.md](SECURITY.md)'deki yolu izle.

## Kurulum

Geliştirme ortamı [README.md](README.md)'nin **Geliştirme** bölümünde anlatılıyor. Kısaca: `npm install`,
`npx supabase start` ile yerel veritabanı, web için `web/` klasöründe `npm run dev`. Gerçek bir Supabase projesine ya da
başkasının verisine bağlanma; yerel veritabanı ve `supabase/scripts/demo-data.sql` yeter.

## Değişiklik gönderirken

1. Depoyu *fork*'la ve kendi dalını aç (`ozellik/…`, `duzeltme/…`).
2. Bir PR tek bir iş yapsın. Açıklamada **önce / sonra** ne değiştiğini ve nasıl denediğini yaz.
3. Göndermeden önce dokunduğun bölümün kontrollerini çalıştır:

   | Bölüm | Komutlar |
   |---|---|
   | Web (`web/`) | `npx tsc -b --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build` |
   | Telefon uygulaması (`src/`) | `npx tsc --noEmit`, `npx expo lint`, `npx jest` |
   | Sunucu fonksiyonları (`supabase/functions`) | ilgili klasörde `deno check index.ts` ve `deno test --allow-all` |
   | Veritabanı (`supabase/migrations`) | `npx supabase test db`; şema değiştiyse `database.types.ts`'i yeniden üret |

4. Yeni davranış için test ekle. Veritabanı değişikliklerinde satır düzeyi güvenliği (RLS) sınayan bir pgTAP testi şart:
   bir öğrenci başka bir öğrencinin verisini asla görememeli.
5. GitHub Actions'taki bütün kontroller yeşil olmadan PR birleştirilmez.

## Kod kuralları

- Katmanlar arası import yönü ESLint ile zorunlu: `routes → core → pages → widgets → features → entities → shared → contracts`.
  Bir dilime yalnızca `index.ts` dosyası üzerinden eriş.
- Kullanıcının gördüğü her metin Türkçe, sade ve kullanıcıya hitap eden dilde olsun.
- Gizli anahtarları (API anahtarı, `service_role` anahtarı, şifre) asla depoya koyma. Örnek değerler `.env.example`
  dosyalarında durur.
- Yapay zekâ çağrıları her zaman öğrencinin kendi anahtarıyla yapılır (`_shared/user-model.ts`); sunucunun anahtarına
  kendiliğinden düşen yeni bir yol ekleme.

## Lisans ve katkılarının hakları

Tekrar **GNU Affero Genel Kamu Lisansı v3 (AGPL-3.0)** ile lisanslıdır ([LICENSE](LICENSE)). Bir PR gönderdiğinde katkın da
aynı lisansla yayımlanır; telif hakkı sende kalır. Ayrıca bir sözleşme imzalaman gerekmiyor.

AGPL'nin anlamı kısaca: Tekrar'ı alıp değiştirebilir ve yayınlayabilirsin. Değiştirdiğin bir kopyayı internette başkalarına
kullandırırsan, kendi değişikliklerinin kaynak kodunu da aynı lisansla onlara açman gerekir. Böylece kim geliştirirse
geliştirsin, iyileştirmeler herkese geri döner.

**Katkı sözleşmesi (CLA) hakkında:** Şu an CLA istemiyoruz. İleride proje, örneğin bir kurumla anlaşmak için ikili
lisansa (AGPL'nin yanında ayrı bir ticari lisans) geçmek isterse, o tarihten sonraki katkılar için bir CLA eklenebilir ya da
önceki katkıcılardan izin istenir. Böyle bir değişiklik olursa önceden duyurulur.

## Davranış

Saygılı ol. Herkes bir yerden başladı; soru sormak, yanlış yapmak ve öğrenmek serbest. Kişisel saldırı, taciz ve ayrımcılık
kabul edilmez; böyle bir durumu proje sahibine bildirebilirsin.
