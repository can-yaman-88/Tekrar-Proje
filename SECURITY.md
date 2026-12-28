# Güvenlik

Rondelet öğrencilerin notlarını, sohbetlerini ve kayıtlı anahtarlarını saklıyor. Bir güvenlik açığı bulduysan teşekkürler;
lütfen öğrencileri korumak için aşağıdaki gibi bildir.

## Nasıl bildirilir

- **Herkese açık issue açma.** Açık düzeltilmeden herkesin göreceği bir yere yazılmasın.
- GitHub'da deponun **Security → Report a vulnerability** düğmesiyle gizli bir bildirim gönder.
- Bildirimde şunlar olsun: açığın ne olduğu, nasıl tekrar edileceği (adım adım), neyi etkilediği ve varsa bir düzeltme önerisi.

Bildirimini birkaç gün içinde yanıtlamaya, doğrulanan açıkları da en kısa sürede düzeltmeye çalışırız. İstersen düzeltme
yayınlandıktan sonra adın teşekkür olarak anılır.

## Kapsam

Özellikle şunlar önemli:

- Bir öğrencinin başka bir öğrencinin verisini görebilmesi ya da değiştirebilmesi (RLS atlatma).
- Kasada saklanan anahtarların (yapay zekâ anahtarı, okul, Gmail, Google Takvim) dışarı sızması.
- Dış yapay zekâ bağlantısında (MCP) yetkisiz erişim.
- Hesap silme ya da veri indirmenin başka bir hesabı etkilemesi.

## Lütfen yapma

- Başkasına ait hesaplarla ya da gerçek öğrenci verisiyle deneme yapma; kendi hesabını ya da yerel kurulumu kullan.
- Hizmeti yavaşlatacak ya da durduracak yük testleri yapma.
