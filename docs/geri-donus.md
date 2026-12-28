# Yayından geri dönüş

Yeni sürüm bir şeyi bozduysa sırayla:

## 1. Hangi sürüm yayında?

Ayarlar › Oturum kartının altında **Yayındaki sürüm** yazar, örneğin `0.1.0 · fe7edeb · 16 Aralık 2026`.
Giriş yapmadan da görülür: site adresinin sonuna `/surum.json` ekle. Yedi harfli kod GitHub'daki
değişikliğin kodudur.

## 2. Siteyi eski sürüme al (veri değişmez)

- **Düğmeyle:** GitHub › Actions › Yayına al › Run workflow. Hedef `web`, sürüm kutusuna çalışan son
  sürümün kodunu yaz.
- **Sunucuda elle:** yayından önce sakladığın eski siteyi geri koy ([sunucuda-yayin.md](sunucuda-yayin.md), 3. adım):

  ```bash
  cd /var/www/tekrar-web
  mv web/dist ~/tekrar-yeni-site
  cp -a ~/tekrar-eski-site web/dist
  ```

  Derleme beklemez, hemen döner. Depoyu eski sürüme alma: gece yedeği aynı klasörden çalışır.

Çoğu sorun burada biter.

## 3. Sunucu fonksiyonlarını eski sürüme al

Asistan, değerlendirme ya da haftalık plan bozulduysa yalnız fonksiyonları eski sürümden gönder. Eski kod ayrı bir
klasörde açılır, asıl klasör olduğu gibi kalır (`fe7edeb` yerine çalışan sürümün kodu):

```bash
cd /var/www/tekrar-web
git worktree add ~/tekrar-eski-kod fe7edeb
cat supabase/.temp/project-ref
npx supabase functions deploy --workdir ~/tekrar-eski-kod --project-ref <üstteki satırın yazdığı kimlik>
git worktree remove ~/tekrar-eski-kod
```

`npm run deploy:backend` kullanma: eski sürüm yeni veritabanını tanımadığı için durur.

## 4. Veritabanı

Veritabanı değişiklikleri geri alınmaz, üstüne düzeltme yazılır. Yeni sürümler yalnız ekler: eski
site ve telefon uygulaması yeni veritabanıyla çalışmayı sürdürür, bu yüzden 2. ve 3. adım çoğunlukla
yeter. Veri gerçekten bozulduysa her gece alınan yedek var: [yedek.md](yedek.md).

**Her yayından önce** sunucuda `npm run yedek:al` çalıştır: geri dönülecek yer gecenin değil, o anın olur.
Yayından sonra `npm run canli:kontrol` sürümü, veritabanını, güvenlik ayarlarını ve yedeği tek ekranda gösterir.
