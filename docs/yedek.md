# Yedek

Supabase'in ücretsiz planında yedek yok. Bu yüzden Rondelet'in sunucusu her gece kendi yedeğini
alır: veritabanının tamamı ve yüklenen dosyalar. Canlı projede hiçbir şey değişmez.

## Bir kez: gece yedeğini kur (sunucuda, 5 dakika)

Sunucuda deponun klasöründe (`/var/www/tekrar-web`):

```bash
git pull
npx supabase projects list   # projen listeleniyorsa giriş duruyor; yoksa: npx supabase login
npm run yedek:kur
```

Son komut iki şey yapar: her gece 03.30 için zamanlayıcıyı kurar ve ilk yedeği hemen alır.
Sonunda `✓ Yedek alındı` ve hesap, satır, dosya sayıları yazar.

- Yedekler `~/tekrar-yedek` klasöründe durur. Son 14 gece, ondan öncesi için haftada bir tane kalır.
- Klasörü yalnız senin kullanıcın okuyabilir. İçinde bütün verin var: başkasıyla paylaşma.
- Çalıştı mı diye bakmak için: `tail -3 ~/tekrar-yedek/yedek.log`
- Durdurmak için: `npm run yedek:kur -- --kaldir`

Gereken: sunucuda Docker (Supabase'in döküm aracı onun içinde çalışır).

## Bir kez: yedeği kendi bilgisayarında geri yükle (15 dakika)

Hiç geri yüklenmemiş yedek, yedek sayılmaz. Bunu bir kez dene, sonra birkaç ayda bir tekrarla.
Bilgisayarında, deponun klasöründe:

1. Son yedeği indir (`KULLANICI@SUNUCU` yerine sunucuya bağlanırken yazdığını yaz):

   ```bash
   mkdir -p ~/tekrar-yedek
   rsync -a KULLANICI@SUNUCU:tekrar-yedek/ ~/tekrar-yedek/
   ls ~/tekrar-yedek/veri
   ```

2. Boş bir yerel Supabase aç (Docker çalışıyor olmalı):

   ```bash
   git pull && npm install
   npx supabase start
   ```

3. Yedeği yükle (`TARİH` yerine 1. adımda gördüğün en yeni klasör adı):

   ```bash
   npm run yedek:geri-yukle -- ~/tekrar-yedek/veri/TARİH
   ```

   `✓ Yedek geri yüklendi` satırı, tablolardaki satır sayılarının yedekle aynı olduğunu da söyler.

4. Uygulamayı bu veriyle aç. `web/.env.local` dosyasına `npx supabase status` komutunun verdiği
   adresi (API URL) ve anon anahtarı yaz, sonra:

   ```bash
   cd web && npm install && npm run dev
   ```

   Tarayıcıda `http://localhost:5173` adresinde her zamanki e-posta ve şifrenle gir. Derslerini ve
   görevlerini görüyorsan yedek çalışıyor demektir.

5. Bitince: `npx supabase stop --no-backup`

Betik yalnız bu bilgisayardaki yerel veritabanına yazar, canlı projeye bağlanamaz. Yerelde zaten
hesap varsa durur; `--uzerine-yaz` eklersen onların yerine yedeği koyar.

## Yedekte olmayanlar

- **Gizli anahtarlar:** yapay zekâ anahtarın, Gmail, Google Takvim ve Moodle bağlantıların. Kasadaki
  şifreleri başka bir projede açılamaz. Geri yükledikten sonra Ayarlar'dan yeniden bağlanır.
- **Açık oturumlar:** herkes yeniden giriş yapar. Şifreler aynı kalır.
- **Supabase panosundaki ayarlar:** giriş ayarları, fonksiyon sırları, zamanlayıcılar.

## Canlı proje kaybolursa

1. Supabase'de yeni bir proje aç, `npx supabase link --project-ref <yeni>` ve `npm run deploy:backend`.
2. Yedeği oraya taşımak elle yapılır ve bir kez denenmiş yerel kopya işe yarar. Bu adım gerçek
   veriyi yazdığı için betiğe bilerek konmadı: o gün gelirse birlikte yapalım.
