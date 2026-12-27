# Deneme sitesi

Yeni sürüm önce burada denenir: ayrı bir Supabase projesi, hayali öğrenciler, ayrı bir adres. Canlı
site ve gerçek verin hiç etkilenmez. Üstünde her sayfada "Deneme sitesi" yazar.

Adresi: `https://can-yaman-88.github.io/Tekrar-Proje/`

## Bir kez: kur (yaklaşık 15 dakika)

### 1. Supabase'de deneme projesini aç

1. [supabase.com/dashboard](https://supabase.com/dashboard) › **New project**.
2. Ad: `tekrar-deneme`. Bölge: gerçek projeninkiyle aynı. Plan: ücretsiz.
3. **Database Password** kutusunda **Generate a password**'e bas ve şifreyi bir yere kopyala.
4. **Create new project**. Hazır olması birkaç dakika sürer.
5. **Project Settings › General** içindeki **Project ID**'yi kopyala.
6. **Project Settings › API Keys** içindeki **anon** anahtarını kopyala (yeni projelerde adı
   **Publishable key** olabilir).

### 2. Supabase erişim anahtarı al

Sağ üstte hesabın › **Account preferences › Access Tokens › Generate new token**. Adı `deneme-sitesi`
olsun, çıkan anahtarı kopyala (bir kez gösterilir).

### 3. GitHub'a beş sırrı yaz

[Depo](https://github.com/can-yaman-88/Tekrar-Proje) › **Settings › Environments › New environment** ›
adı tam olarak `deneme-sitesi`. Açılan sayfada **Add environment secret** ile:

| Ad | Değer |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | 2. adımdaki erişim anahtarı |
| `SUPABASE_PROJECT_REF` | **deneme** projesinin Project ID'si |
| `SUPABASE_DB_PASSWORD` | deneme projesinin veritabanı şifresi |
| `VITE_SUPABASE_ANON_KEY` | deneme projesinin anon anahtarı |
| `DENEME_SIFRESI` | deneme hesapları için uyduracağın şifre, en az 8 karakter, başka yerde kullanmadığın |

### 4. GitHub Pages'i aç

**Settings › Pages › Build and deployment › Source: GitHub Actions**.

### 5. Düğmeye bas

**Actions › Deneme sitesi › Run workflow › Run workflow**. Yaklaşık 10 dakika sürer. Yeşil olunca adresi
aç ve `arkadas1@tekrar.test` ile, `DENEME_SIFRESI`'ne yazdığın şifreyle gir.

## Her yeni sürümde

Yalnız 5. adım. **Deneme hesapları** kutusu:

- **olduğu gibi kalsın:** hesaplarda yapılanlar durur, yalnız kod yenilenir.
- **baştan aç:** bütün deneme hesapları silinip ilk günkü hâline döner. Yeni bir arkadaşla denemeden
  önce bunu seç.
- **yalnız sonuçları göster:** hiçbir şeyi değiştirmez; beş arkadaşın her biri plana kaç dakikada ulaştı, yazar.

Beş arkadaşla deneme nasıl yapılır: [arkadas-denemesi.md](arkadas-denemesi.md).

## Hesaplar

| Hesap | Nasıl |
|---|---|
| `arkadas1@tekrar.test` … `arkadas5@tekrar.test` | boş: ilk giriş ekranı baştan başlar |
| `deniz.makine@tekrar.test`, `ece.endustri@tekrar.test`, `kerem.bilgisayar@tekrar.test` | dolu: dersleri, sınavları, geçmişi var |

Hepsinin şifresi aynı. Yeni kayıt kapalıdır, buraya gerçek e-posta ya da gerçek ders notu koymayın.
Yapay zekâ anahtarı tanımlı değildir: site anahtarsız bir öğrencinin göreceği hâliyle açılır.

## Güvenlik

- Düğme önce projeye bakar: deneme dışında üçten çok hesap görürse hiçbir şey yapmadan durur. Yanlışlıkla
  gerçek projenin kimliğini yazsan da gerçek verin değişmez.
- Ücretsiz bir Supabase projesi bir hafta kullanılmazsa durur. Denemeden bir gün önce panoya bak;
  durmuşsa **Restore project**'e bas, sonra düğmeyi yeniden çalıştır.
