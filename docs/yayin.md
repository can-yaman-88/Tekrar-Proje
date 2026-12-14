# Terminal açmadan yayına alma

GitHub'daki **Actions → Yayına al → Run workflow** düğmesi, bilgisayarından
`npm run deploy:backend` ile yaptığın işi GitHub'ın kendi makinesinde yapar.
Kendiliğinden hiç çalışmaz; yalnız sen düğmeye basınca başlar.

## Bir kez yapılacaklar

1. Repo → **Settings → Secrets and variables → Actions → New repository secret**:
   - `SUPABASE_ACCESS_TOKEN`: supabase.com → Account → Access Tokens → yeni token
   - `SUPABASE_PROJECT_REF`: Supabase'de Project Settings → General → Project ID
   - `SUPABASE_DB_PASSWORD`: projenin veritabanı şifresi
   - `VITE_SUPABASE_URL`: `https://<Project ID>.supabase.co`
   - `VITE_SUPABASE_ANON_KEY`: Project Settings → API → `anon` anahtarı
   - İsteğe bağlı: sunucuda kendi yapay zekâ anahtarın kalacaksa `LLM_PROVIDER`,
     `OPENROUTER_API_KEY` vb. Boş bıraktıkların atlanır, projedeki değer korunur.
2. Web'i Cloudflare Pages'te yayınlamak istersen: Cloudflare'de bir Pages projesi
   aç, sonra `CLOUDFLARE_API_TOKEN` ve `CLOUDFLARE_ACCOUNT_ID` sırlarını ve
   **Variables** sekmesinde `CLOUDFLARE_PAGES_PROJECT` değişkenini (projenin adı)
   ekle. Bunlar yoksa web derlemesi yalnız indirilebilir dosya olarak saklanır.
3. Düğme, bu dosya repo'nun varsayılan dalında (`main`) olduğunda görünür.

## Her yayında

- **deneme** (varsayılan): projede hiçbir şeyi değiştirmez; gidecek
  migration'ları ve fonksiyonları listeler, web'i derler.
- **sunucu**: şemayı, fonksiyon sırlarını ve Edge Function'ları gönderir.
- **web**: web'i derler ve (ayarlıysa) Cloudflare Pages'e yükler.
- **hepsi**: ikisi birden.

Önce **deneme** çalıştırıp listeye bakmak, sonra asıl yayını yapmak en güvenlisi.

Not otomasyonu (`automation/`) kendi sunucunda systemd ile çalışır; bu düğme
ona dokunmaz.
