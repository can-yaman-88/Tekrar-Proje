# Yayından geri dönüş

Yeni sürüm bir şeyi bozduysa sırayla:

## 1. Hangi sürüm yayında?

Ayarlar › Oturum kartının altında **Yayındaki sürüm** yazar, örneğin `0.1.0 · fe7edeb · 16 Aralık 2026`.
Giriş yapmadan da görülür: site adresinin sonuna `/surum.json` ekle. Yedi harfli kod GitHub'daki
değişikliğin kodudur.

## 2. Siteyi eski sürüme al (veri değişmez)

- **Düğmeyle:** GitHub › Actions › Yayına al › Run workflow. Hedef `web`, sürüm kutusuna çalışan son
  sürümün kodunu yaz.
- **Sunucuda elle:**

  ```bash
  cd /var/www/tekrar-web
  git fetch && git checkout <çalışan sürümün kodu>
  cd web && npm ci && npm run build
  ```

  ve `dist` klasörünü her zamanki yere koy. Sonra ana dala dönmek için `git checkout main`.

Çoğu sorun burada biter.

## 3. Sunucu fonksiyonlarını eski sürüme al

Asistan, değerlendirme ya da haftalık plan bozulduysa, aynı eski sürüm açıkken yalnız fonksiyonları
gönder. `npm run deploy:backend` kullanma: eski sürüm yeni veritabanını tanımadığı için durur.

```bash
npx supabase functions deploy
```

## 4. Veritabanı

Veritabanı değişiklikleri geri alınmaz, üstüne düzeltme yazılır. Yeni sürümler yalnız ekler: eski
site ve telefon uygulaması yeni veritabanıyla çalışmayı sürdürür, bu yüzden 2. ve 3. adım çoğunlukla
yeter. Veri gerçekten bozulduysa her gece alınan yedek var: [yedek.md](yedek.md).

**Her yayından önce** sunucuda `npm run yedek:al` çalıştır: geri dönülecek yer gecenin değil, o anın olur.
Yayından sonra `npm run canli:kontrol` sürümü, veritabanını, güvenlik ayarlarını ve yedeği tek ekranda gösterir.
