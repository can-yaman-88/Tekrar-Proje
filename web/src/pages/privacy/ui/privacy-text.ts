import { APP, APP_NAME } from '@domain/app-name';

/**
 * The aydınlatma metni (KVKK md. 10). The bracketed parts are for the
 * project's owner to fill in before Tekrar opens to other students, and the
 * whole text should be read by someone who knows the law.
 */
export const PRIVACY_OWNER = {
  name: '[Veri sorumlusunun adı soyadı]',
  contact: '[iletişim e-posta adresi]',
  hostingRegion: '[Supabase sunucu bölgesi]',
  updated: '14 Aralık 2026',
};

export interface PrivacySection {
  title: string;
  paragraphs?: string[];
  items?: string[];
}

export const PRIVACY_SECTIONS: PrivacySection[] = [
  {
    title: 'Veri sorumlusu',
    paragraphs: [
      `${APP_NAME}, öğrencilerin ders çalışmasını planlamaları için geliştirilen açık kaynak ve ücretsiz bir uygulamadır. 6698 sayılı Kişisel Verilerin Korunması Kanunu ("KVKK") kapsamında veri sorumlusu ${PRIVACY_OWNER.name}'dır. Bize ${PRIVACY_OWNER.contact} adresinden ulaşabilirsin.`,
    ],
  },
  {
    title: 'Hangi verilerini işliyoruz',
    items: [
      'Hesap bilgilerin: e-posta adresin ve şifrenin geri çevrilemeyen özeti.',
      'Profil ve ayarların: görünen adın, saat dilimin, günlük çalışma kapasiten ve uygulama tercihlerin.',
      'Çalışma içeriklerin: derslerin, konuların, sınavların, görevlerin, notların, kartların, değerlendirmelerin ve asistanla sohbetlerin.',
      'Yüklediğin dosyalar: izlenceler, ders notları, fotoğraflar ve benzerleri.',
      'Bağladığın hizmetlerin anahtarları: kendi yapay zekâ anahtarın, okul sistemi, Google Takvim ve Gmail bağlantıların. Bunlar şifreli kasada saklanır ve uygulamaya geri gönderilmez.',
      `Dış yapay zekâ günlükleri: bağladığın Claude, ChatGPT gibi bir yapay zekânın ${APP_NAME} içinde yaptığı işlemlerin kaydı.`,
      'Teknik kayıtlar: hata kayıtları ve kötüye kullanımı önlemek için istek sayıları.',
    ],
  },
  {
    title: 'Neden ve hangi hukuki sebeple',
    paragraphs: [
      `Verilerini yalnızca ${APP_NAME} hizmetini sana sunmak için işleriz: planını hazırlamak, notlarını ve kartlarını saklamak, istediğinde yapay zekâ özelliklerini çalıştırmak. Hukuki sebep, kullandığın hizmetin sunulmasıdır (KVKK md. 5/2-c).`,
      'Hataları gidermek ve hizmeti kötüye kullanıma karşı korumak için tutulan teknik kayıtların hukuki sebebi meşru menfaattir (KVKK md. 5/2-f).',
      'Verilerini satmayız, reklam için kullanmayız ve başka bir amaçla paylaşmayız.',
    ],
  },
  {
    title: 'Kimlere aktarılıyor',
    items: [
      `Barındırma: veriler Supabase altyapısında (${PRIVACY_OWNER.hostingRegion}) saklanır.`,
      `Yapay zekâ sağlayıcısı: ${APP.of} yapay zekâ özelliklerini kullandığında, o işin gerektirdiği içerik kendi anahtarınla seçtiğin sağlayıcıya (ör. OpenRouter ve onun aracılık ettiği model sağlayıcısı) gönderilir.`,
      'Dış yapay zekâ: Claude, ChatGPT gibi bir yapay zekâyı sen bağlarsan, o yapay zekâ senin izin verdiğin araçlarla verilerini okuyabilir ve değiştirebilir.',
      'Google Takvim, Gmail ve okul sistemi: yalnızca sen bağlarsan ve yalnızca bağlantının gerektirdiği kadar.',
      'Bu hizmetlerin sunucuları yurt dışında olabilir. Bağlantıları sen başlatırsın ve istediğin zaman Ayarlar’dan kaldırabilirsin.',
    ],
  },
  {
    title: 'Ne kadar süre saklıyoruz',
    paragraphs: [
      'Verilerin hesabın açık kaldığı sürece saklanır. Bazı kayıtları (ör. dış yapay zekâ günlüğü) Ayarlar’da seçtiğin süre sonunda kendiliğimizden sileriz.',
      'Hesabını sildiğinde kayıtların, dosyaların ve kayıtlı anahtarların hemen silinir. Barındırma sağlayıcısının yedeklerinde kalan kopyalar, yedeklerin kendi saklama süresi dolunca silinir.',
    ],
  },
  {
    title: 'Hakların',
    paragraphs: ['KVKK md. 11 uyarınca şunları isteyebilirsin:'],
    items: [
      'Verilerinin işlenip işlenmediğini öğrenmek ve işlendiyse bilgi istemek.',
      'İşlenme amacını ve amacına uygun kullanılıp kullanılmadığını öğrenmek.',
      'Yurt içinde veya yurt dışında aktarıldığı kişileri bilmek.',
      'Eksik ya da yanlış işlenmişse düzeltilmesini, silinmesini veya yok edilmesini istemek.',
      'Bu düzeltme ve silmelerin aktarıldığı kişilere bildirilmesini istemek.',
      'Yalnızca otomatik sistemlerle analiz edilmesi sonucu aleyhine bir sonuç çıkmasına itiraz etmek.',
      'Kanuna aykırı işleme nedeniyle zarara uğradıysan zararının giderilmesini istemek.',
    ],
  },
  {
    title: 'Haklarını nasıl kullanırsın',
    paragraphs: [
      'Ayarlar → Hesap ve veriler → Verilerin ve hesabın bölümünden bütün kayıtlarını tek dosya olarak indirebilir ya da hesabını kalıcı olarak silebilirsin.',
      `Diğer istekler için ${PRIVACY_OWNER.contact} adresine yaz. Başvurunu en geç 30 gün içinde yanıtlarız.`,
    ],
  },
];
