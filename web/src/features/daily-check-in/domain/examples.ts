import type { StudyStyle } from '@domain/study-style';

/**
 * The sentences a tired student types most. One click, and they can still add
 * to it — "Bugün hiç çalışamadım." is a complete report on its own.
 */
export const QUICK_PHRASES = [
  'Bugünkü görevlerin hepsini bitirdim.',
  'Bugün hiç çalışamadım.',
  'Yarın sadece 1 saatim var.',
  'Yarın ne var?',
] as const;

/**
 * What a "/" command can be asked. Each is something a report could not do
 * well on its own: choosing the work needs the whole state.
 */
export const COMMANDS: readonly string[] = [
  '/bugüne diferansiyel görevleri ekle',
  '/Laplace sınavını bugüne al, kapasiteyi aşabilirsin',
  '/bugün 2 saatim var, en gerideki dersten iş koy',
  '/yarına tekrar zamanı gelen konuları ekle',
  '/fizikte yarım kalan konuları bu haftaya yerleştir',
  '/bugünkü planı 1 saate indir, kalanı haftaya dağıt',
  '/vizeye kadar MATH 212 konularını tamamla',
];

const GROUPS_TITLE = 'Düzen ve gruplar';

/**
 * Everything the report understands, by the kind of day it comes from. A power
 * nobody has heard of is a power nobody uses.
 */
const EXAMPLES: readonly { title: string; lines: readonly string[] }[] = [
  {
    title: 'Komut ("/" ile başlar, tüm durumun gönderilir)',
    lines: [
      '/bugüne diferansiyel görevleri ekle',
      '/bugün 2 saatim var, en gerideki dersten iş koy',
      '/yarına tekrar zamanı gelen konuları ekle',
      '/bugüne iki sınav daha koy, kapasiteyi aşabilirsin',
    ],
  },
  {
    title: 'Ne yaptın',
    lines: ['30 kafes sorusundan 24’ü doğru', 'Carnot’ta takıldım ama kitaba bakınca çözdüm', 'dün Gauss’a 40 dakika harcadım'],
  },
  { title: 'Hepsi birden', lines: ['bugünkü her şeyi bitirdim', 'Gauss hariç hepsini yaptım', 'bugün hiç çalışamadım'] },
  { title: 'Plan dışı', lines: ['plan dışı 15 türev sorusu çözdüm, 12 doğru', 'fazladan bir saat kinematik tekrar ettim'] },
  {
    title: 'Günlerin',
    lines: [
      'yarın sadece 1 saatim var',
      'önümüzdeki 3 gün çok yoğunum, hafiflet',
      'cumadan pazartesiye kadar yokum',
      'pazarları artık çalışabiliyorum',
      'bu hafta kapasiteyi aşabilirsin',
    ],
  },
  {
    title: GROUPS_TITLE,
    lines: [
      'grupları dağıt',
      'salı ile perşembenin görevlerini değiştir',
      'görevleri konu sırasına göre diz, günlerdeki sayı aynı kalsın',
      'haftayı düzenle',
      'geciken işleri önümüzdeki günlere dağıt',
      'tüm görevleri İngilizce yap',
    ],
  },
  {
    title: 'Dersler ve sınavlar',
    lines: [
      'bu hafta kimyayı dondur',
      'yarın sadece fiziğe çalışacağım',
      'fizik vizesi için plan çıkar',
      'vizeden 65 aldım, Gauss’ta zorlandım',
      'vize 1 ilk beş haftayı kapsıyor',
    ],
  },
  {
    title: 'Yeni iş',
    lines: ['İngilizce ödevi yarın gece 12’ye kadar', 'yarın 20 türev sorusu çözeceğim', 'fizik ödevini üç adıma böl'],
  },
  {
    title: 'Düzeltme',
    lines: [
      'fizik ödevi 25 soruymuş',
      'bunu cumaya al',
      'vize 5 Aralık’a ertelendi',
      'geçen takıldığım bağıl hız meselesi oturdu',
      'fizik ödevi acil',
      'az önceki değerlendirmeyi geri al',
    ],
  },
  { title: 'Hatırlat', lines: ['yarın 9’da fizik ödevini hatırlat', 'cuma akşamı quizi hatırlat'] },
  { title: 'Sor', lines: ['yarın ne var?', 'hangi ödevlerin teslimi yakın?', 'nerelerde zayıfım?'] },
  {
    title: 'Dosyalarla',
    lines: ['fizikten ödev verildi, PDF’i ekte', 'Gauss setini bitirdim, çözümlerim ekte', 'Gauss slaytlarını ekledim'],
  },
];

/** The examples in the student's own study style: only one who works that way is told to group a konsept with its Feynman. */
export const examplesOf = (style: StudyStyle): typeof EXAMPLES =>
  style === 'feynman'
    ? EXAMPLES.map((group) => (group.title === GROUPS_TITLE ? { ...group, lines: ['konsept ve feynmanı grupla', ...group.lines] } : group))
    : EXAMPLES;
