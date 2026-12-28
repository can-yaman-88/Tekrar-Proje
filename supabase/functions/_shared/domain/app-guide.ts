// The app's guide: what each screen is for and how things are done there, in
// the student's words and with the screens' own names.
//
// Rehber (the assistant's guide mode, assistant-chat/guide.ts) reads it as its
// only source on screens and buttons. When a screen or a button is renamed,
// change it here too: Rehber would otherwise send students to a button that
// is not there.
//
// Paths are the web app's own (web/src/shared/config/routes.ts); `#…` opens
// Ayarlar on that card (SETTINGS_SECTIONS there). Rehber writes them as
// Markdown links, which the app opens in place.
import { APP, APP_NAME } from './app-name.ts';
import { APP_MODULE_LABELS, isAppModuleId, isModuleOpen } from './modules.ts';
import { STUDY_STYLE, STUDY_STYLES } from './study-style.ts';

/** Ayarlar's cards a link can open (/settings#…), as the Settings page names them. */
export const GUIDE_SETTINGS_ANCHORS = {
  modules: 'bolumler',
  syllabus: 'izlence',
  termWeek: 'donem-haftasi',
  classSchedule: 'ders-programi',
  studyStyle: 'calisma-duzeni',
  capacity: 'kapasite',
  aiKey: 'yapay-zeka-anahtari',
  outsideAi: 'dis-yapay-zeka',
} as const;

const settings = (anchor: keyof typeof GUIDE_SETTINGS_ANCHORS): string => `/settings#${GUIDE_SETTINGS_ANCHORS[anchor]}`;

export interface GuidePage {
  id: string;
  title: string;
  /** The page's address, for links. */
  path: string;
  /** Where it is in the app: the section, then its tab (web/src/shared/config/sections.ts). */
  menu: string;
  /**
   * The part of the app the page belongs to, as Ayarlar › Kullandığın
   * bölümler names it (profiles.hidden_modules): hidden with it.
   */
  module?: string;
  /** One sentence: what the page is for. */
  summary: string;
  /** How things are done there, with the buttons' own names. */
  howTo: readonly string[];
}

export const GUIDE_PAGES: readonly GuidePage[] = [
  {
    id: 'setup',
    title: 'İlk kurulum',
    path: '/hos-geldin',
    menu: 'İlk girişte kendiliğinden açılır; sonra Ayarlar › Hesap ve veriler › İlk kurulum',
    summary: 'Dört kısa adım: derslerin, konuların, sınavların, vaktin ve çalışma düzenin. Sonunda ilk haftanın planı açılır.',
    howTo: [
      'Dersin adını yazıp “Ekle”ye basarsın; her derse konularını yapıştırır, izlencesini yükler ya da “Konusuz çalış”ı seçersin.',
      'Bir soruyu boş bırakıp “Devam”a basabilirsin; yazdıkların hemen kaydedilir.',
      '“İlk haftamı göster” haftanın planını önizleme olarak açar; “Planı uygula”ya basınca görevlerin günlere yerleşir.',
      'Yarıda bırakırsan Bugün’de “Kuruluma devam et” çıkar.',
    ],
  },
  {
    id: 'today',
    title: 'Bugün',
    path: '/',
    menu: 'Bugün',
    summary: 'Şimdi ne yapacağın: sıradaki iş, günün kalan işleri, en yakın sınav ya da teslim ve “Günü kapat”.',
    howTo: [
      '“Başla” sıradaki işin sayacını açar; bitince “Bitirdim”, mola için “Ara ver”.',
      'Sonraki işlerden birine dokununca seçenekleri açılır: “Buna başla”, “Yarına bırak”, “Görevi aç”. Bitirdiğin işi yanındaki yuvarlakla da işaretlersin.',
      '“Görev ekle” ile kendi işini yazarsın; konu seçmezsen dersin geneline eklenir.',
      'Plan boşsa “Haftayı planla” konularını günlere dağıtır ve önce gösterir; yapay zekâ anahtarı istemez. “Asistanla planla” ise isteğini kendi sözlerinle yazmak içindir.',
      'Üstte en çok bir uyarı durur; “… uyarı daha”ya basınca ötekiler açılır. Geciken iş uyarısındaki “Gözden geçir” onları dağıtmayı önerir.',
      '“Günü kapat” günlük değerlendirmeyi açar.',
    ],
  },
  {
    id: 'task',
    title: 'Görev sayfası',
    path: '/',
    menu: 'Bugün › bir işe dokun › “Görevi aç” (ya da Plan › Hafta’da adına tıkla)',
    summary: 'Bir görevin ayrıntısı, sayacı, notları ve ekleri.',
    howTo: [
      'Sayacı görev sayfasından başlatırsın; önce kısa bir hazırlık ekranı açılır, “Brifingi atla” ile doğrudan başlarsın.',
      '“Tam ekranda başlat” odak ekranını açar. Bitince “Bitir ve kaydet”.',
      '“Asistanla çalış” bu görev için yeni bir asistan sohbeti açar; sohbet görevin eklerinde durur.',
    ],
  },
  {
    id: 'assistant',
    title: 'Asistan',
    path: '/assistant',
    menu: 'Asistan › Sohbet',
    summary: 'Planını, görevlerini ve derslerini bilen yapay zekâ: soru sor, plan yaptır, çalışma kâğıdı ya da test hazırlat.',
    howTo: [
      'Kutuya yaz ve gönder. @ ile bir ders, konu, sınav ya da görev; # ile bir ek; / ile hazır istekler (Vize planı, Eksik analizi, Gecikenleri dağıt, Feynman kontrolü, Çalışma kâğıdı, Kart çıkar, Günü boşalt).',
      'Kutunun altındaki düğmeler cevabın ne yapabileceğini belirler: “⚡ Plan & Görev Değiştirme İzni” (kapalıyken yalnızca tavsiye verir), “🌐 Web & Akademik Araştırma”, “📄 Dosya & Sınav Üretici”.',
      '“📋 Durum gönderiliyor” açıkken derslerin, sınavların, günlerin ve görevlerin soruyla birlikte gider; plan sorularında aç.',
      'Bir plan ya da değişiklik önce önizleme kartı olarak gelir; “Uygula”ya basmadan hiçbir şey değişmez ve her değişiklik kartından geri alınır.',
      'Hazırlanan belge ve testler sağdaki çalışma tuvalinde açılır.',
    ],
  },
  {
    id: 'outside-assistant',
    title: 'Dış Asistan',
    path: '/dis-asistan',
    menu: 'Asistan › Dış Asistan',
    module: 'outside_assistant',
    summary: `Bağladığın yapay zekâların (Claude, ChatGPT…) ${APP.at} ne yaptığı ve senden onay bekleyenler.`,
    howTo: [
      'Her satır bir dış yapay zekâ işidir; açınca adım adım ne yapıldığını görürsün.',
      'Günlük konuşmalara göre gruplanır; bir konuşmanın başlığına basınca içindeki işler açılır.',
      'Onay bekleyen kartlar sağdaki “Bekleyen onaylar” sütunundadır (telefonda “Bekleyenler” sekmesi); onaylar ya da reddedersin.',
      'En üstteki “Claude panosu”, bağladığın yapay zekânın senin için tuttuğu tek bir özet nottur; her güncellemede eski sürümü saklanır (“Sürümler”).',
      'Satırları süzebilir, silebilir, süresi geçenleri kendiliğinden sildirebilirsin (sayfanın ayarları).',
      `Bir yapay zekâyı bağlamak için Ayarlar › Gelişmiş › Dış yapay zekâ bağlantıları (MCP) (${settings('outsideAi')}).`,
    ],
  },
  {
    id: 'notes',
    title: 'Notlar',
    path: '/notes',
    menu: 'Dersler › Notlar',
    module: 'notes',
    summary: 'Kendi notların; birbirine bağlanır, konulara ve görevlere eklenir.',
    howTo: ['“Yeni not” ile yazarsın. Notların arasındaki bağlantıların haritası (Bilgi grafiği) açtıysan sayfanın üstündeki “Grafik” düğmesindedir.'],
  },
  {
    id: 'cards',
    title: 'Kartlar',
    path: '/cards',
    menu: 'Tekrar › Kartlar',
    module: 'cards',
    summary: 'Bilgi kartları: unutmak üzere olduğunda tam zamanında sorulur.',
    howTo: ['“Kart ekle” ile kendi kartını yazarsın; asistan da “Kart çıkar” ile taslak kart hazırlar.'],
  },
  {
    id: 'files',
    title: 'Dosyalar',
    path: '/files',
    menu: 'Dersler › Dosyalar',
    summary: 'PDF’lerin, fotoğrafların ve belgelerin; derslere ve konulara göre klasörlerde.',
    howTo: ['Dosyalar ders ve konu klasörlerinde durur; arama kutusu içinde geçen sözle bulur.'],
  },
  {
    id: 'automation',
    title: 'Not otomasyonu',
    path: '/automation',
    menu: 'Dersler › Not otomasyonu',
    module: 'note_automation',
    summary: 'Bilgisayarındaki not temizleme betiklerine bağlanan sayfa; bilgisayarında eşlenmiş bir çalışan gerekir.',
    howTo: ['Bilgisayarında çalışanı kurup bu sayfadan eşlersin; işler sırayla orada çalışır.'],
  },
  {
    id: 'week',
    title: 'Hafta',
    path: '/week',
    menu: 'Plan › Hafta',
    summary: 'Haftanın yedi günü: her günün işi ve çalışma bütçesine göre doluluğu.',
    howTo: [
      '“Haftayı planla” haftanın işlerini günlere dağıtır; önizlemeyi görür, “Planı uygula”ya basınca yazılır ve Geçmiş’ten geri alınır.',
      'Konu girmek istemediğin bir ders için ders sayfasında “Konusuz planla”yı aç: plan o derse haftada bir genel çalışma koyar.',
    ],
  },
  {
    id: 'check-in',
    title: 'Günlük değerlendirme',
    path: '/check-in',
    menu: 'Bugün › “Günü kapat”',
    summary: 'Günün sonunda ne yaptığını yazdığın yer; plan yazdıklarına göre kendiliğinden güncellenir.',
    howTo: [
      'Bir arkadaşına anlatır gibi yaz: “Gauss hariç hepsini yaptım”, “30 sorudan 24’ü doğru”, “yarın sadece 1 saatim var”, “vize 5 Aralık’a ertelendi”.',
      '“/ Komut” ile istek yazarsın: “/bugün 2 saatim var, en gerideki dersten iş koy”.',
      'Yanlış anlaşılan bir değerlendirme Geçmiş’ten geri alınır.',
    ],
  },
  {
    id: 'mas',
    title: 'MAS kokpiti',
    path: '/mas',
    menu: 'Plan › Projeler › MAS kokpiti',
    module: 'mas',
    summary: 'Ders dışı işlerin ve yan projelerin: günlük, haftalık ve aylık görünüm.',
    howTo: ['Çalışma gününden süre ayıran MAS işleri o günün ders çalışma bütçesinden düşülür.'],
  },
  {
    id: 'day',
    title: 'Günüm',
    path: '/projects/day',
    menu: 'Plan › Projeler',
    module: 'mas',
    summary: 'Günün ders dışı planı: rutinler, proje işleri ve zaman blokları.',
    howTo: ['Başka bir günü üstteki tarih seçiciden açarsın.'],
  },
  {
    id: 'projects',
    title: 'Projeler',
    path: '/projects',
    menu: 'Plan › Projeler › Projeler',
    module: 'mas',
    summary: 'Her yan projenin odası: bağlam notu, bağlantılar, hedefler, sayfalar ve görevler.',
    howTo: ['Bir projeyi “Dondur” ile bekletir, “Uyandır” ile geri getirirsin.'],
  },
  {
    id: 'radar',
    title: 'Okul takvimi',
    path: '/radar',
    menu: 'Plan › Okul takvimi',
    module: 'radar',
    summary: 'Okulunun Moodle takviminden (açtıysan Gmail’inden de) gelenler; hiçbiri sen onaylamadan planına girmez.',
    howTo: [
      'Okul takvimi için Moodle’daki takvim dışa aktarma bağlantısını (“Get calendar URL”) yapıştırırsın.',
      'Gelen önerileri işaretleyip “Seçilenleri uygula”ya basarsın.',
    ],
  },
  {
    id: 'exam-analysis',
    title: 'Sınav analizi',
    path: '/exam-analysis',
    menu: 'Dersler › Sınav analizi',
    module: 'exam_analysis',
    summary: 'Eski vize ve finallerin sorularına ayrılır ve konulara bağlanır; planına dokunmaz.',
    howTo: ['Bir dersin eski sınavını yükle; sorular konulara bağlanır.'],
  },
  {
    id: 'weekly-summary',
    title: 'Haftalık özet',
    path: '/weekly-summary',
    menu: 'Plan › Haftalık özet',
    summary: 'Haftanın dürüst özeti: ne planlandı, ne bitti, ne kaldı.',
    howTo: ['Haftanın sonunda bak; neyin kaldığını ve nedenini görürsün.'],
  },
  {
    id: 'study-time',
    title: 'Çalışma süreleri',
    path: '/study-time',
    menu: 'Plan › Çalışma süreleri',
    module: 'study_time',
    summary: `${APP_NAME} kronometresi, Focus Timer ve elle girilen bütün sürelerin özeti.`,
    howTo: ['Bir aralık seçince ders ders ve gün gün ne kadar çalıştığını görürsün.'],
  },
  {
    id: 'history',
    title: 'Geçmiş',
    path: '/history',
    menu: 'Sağ üstteki hesap menüsü › Geçmiş',
    summary: 'Yazdığın değerlendirmeler, bitirdiğin işler ve uygulanan planlar.',
    howTo: ['Sekmeler: “Değerlendirmeler”, “Biten işler”, “Planlar”. Bir değerlendirmeyi ya da planı buradan geri alırsın.'],
  },
  {
    id: 'notebook',
    title: 'Defter',
    path: '/notebook',
    menu: 'Tekrar › Defter',
    module: 'notebook',
    summary: 'Aralıklı tekrar takvimin ve çalışırken takıldığın yerlerin kaydı.',
    howTo: ['Takıldığın bir yeri “Yeni madde ekle” ile yazarsın; çözülünce çözülenlere geçer.'],
  },
  {
    id: 'courses',
    title: 'Dersler',
    path: '/courses',
    menu: 'Dersler',
    summary: 'Her dersin konuları izlence sırasıyla, sınavları ve çalışma süresi.',
    howTo: [
      'Bir derse tıkla: konular hafta hafta, sınavlar kartında sınav eklersin.',
      'Bir sınava tıklayınca sınav sayfası açılır; kapsadığı konuları orada seçersin.',
      'İzlencede teslim ya da sınav bulunduysa üstte “Gözden geçir” çıkar: yanlış olanı düzeltir, işaretlediklerini eklersin.',
      '“Ders ekle” ile dersi elle eklersin; dersin sayfasındaki “Konu ekle” haftalık listeyi yapıştırmanı ister, haftaları kendisi bulur.',
      '“Düzenle” ile konunun adını ve haftasını değiştirir, konuyu döngüden çıkarır ya da silersin; silinen konu Geçmiş’ten geri gelir.',
      `İzlencen varsa yükle (Ayarlar › Dersler ve dönem › İzlence yükle, ${settings('syllabus')}): ders, konular ve sınavlar kendiliğinden çıkar.`,
    ],
  },
  {
    id: 'review-radar',
    title: 'Zayıf konular',
    path: '/review-radar',
    menu: 'Tekrar › Zayıf konular',
    module: 'review_radar',
    summary: 'Unutulmak üzere olan konular; tekrar günü gelen konunun görevi o gün Bugün’e düşer.',
    howTo: ['Bir konuya tıklayınca son çalışmanı ve tekrar geçmişini görürsün.'],
  },
  {
    id: 'progress',
    title: 'Gidişat',
    path: '/progress',
    menu: 'Plan › Gidişat',
    summary: 'Her ders için kaç konunun bittiği ve son haftaların hızıyla sınava yetişip yetişmediğin.',
    howTo: ['Yeterli veri yoksa tahmin uydurulmaz; birkaç hafta çalıştıkça dolar.'],
  },
  {
    id: 'settings',
    title: 'Ayarlar',
    path: '/settings',
    menu: 'Sağ üstteki hesap menüsü › Ayarlar',
    summary: 'Beş grup: Hesap ve veriler, Dersler ve dönem, Planlama, Görünüm ve bildirimler, Gelişmiş.',
    howTo: [
      `Görünüm ve bildirimler › “Kullandığın bölümler” (${settings('modules')}): kullanmadığın bölümü kapatınca menüden kalkar ve senin için görev de hatırlatma da üretmez; verilerin silinmez. “Aralıklı tekrar” da buradan kapanır: kapalıyken tekrar görevi ve hatırlatması çıkmaz. Projeler, Dış Asistan, Not otomasyonu, Sınav analizi, Bilgi grafiği, Gmail radarı ve Focus Timer yeni hesapta kapalı gelir, aynı karttaki “Gelişmiş”ten açılır.`,
      `Dersler ve dönem › “İzlence yükle” (${settings('syllabus')}): dersin PDF izlencesi; konular eklenir, bulunan teslimler ve sınavlar “Gözden geçir” listesinde onayını bekler. Yapay zekâ anahtarı ister, taranmış PDF okunamaz.`,
      `Dersler ve dönem › “Dönem haftası” (${settings('termWeek')}): dönemin kaçıncı haftasındasın.`,
      `Dersler ve dönem › “Sabit program ve gün penceresi” (${settings('classSchedule')}): haftalık ders saatlerin.`,
      `Planlama › “Çalışma düzeni” (${settings('studyStyle')}): bir konuyu hangi adımlarla çalıştığın, ne zaman bitmiş sayıldığı ve tekrarların ne sıklıkla geldiği. ${STUDY_STYLES.map((style) => `“${STUDY_STYLE[style].name}”: ${STUDY_STYLE[style].summary}`).join(' ')} “Bu düzene geç”e basınca değişir; bitirdiğin konular bitmiş kalır, plandaki görevlerin yerinde durur.`,
      `Planlama › “Günlük çalışma kapasiten” (${settings('capacity')}): her gün en fazla ne kadar çalışacağın.`,
      `Gelişmiş › “Yapay zekâ anahtarı” (${settings('aiKey')}): kendi OpenRouter anahtarın; kartta nasıl alınacağı adım adım yazar.`,
      'Hesap ve veriler: “Hesap” kartında “Şifreyi değiştir”; “Verilerin ve hesabın” kartından bütün verini indirir ya da hesabını silersin.',
    ],
  },
];

export interface GuideFaqItem {
  question: string;
  answer: string;
}

/** Questions students ask often, with the answer the app gives. */
export const GUIDE_FAQ: readonly GuideFaqItem[] = [
  {
    question: 'Nereden başlamalıyım?',
    answer:
      'İlk kurulumdan (/hos-geldin): derslerini, konularını, sınavlarını ve vaktini yaz, sonunda ilk haftanın planı açılır. Sonra her gün Bugün’ü açar, sıradaki işe “Başla” dersin. Yapay zekâ anahtarı gerekmez; isteyen özelliğe dokununca sorulur.',
  },
  {
    question: 'Uygulama nasıl işliyor?',
    answer:
      'İzlence dersleri ve konuları verir → plan konuları günlere dağıtır → sen Bugün’deki görevleri çalışırsın → günlük değerlendirmede ne olduğunu yazarsın → plan buna göre kendini düzeltir.',
  },
  {
    question: 'Asistan neler yapabilir?',
    answer:
      'Ders sorularını cevaplar, eklediğin PDF ve fotoğrafları okur, haftanı planlar, görev ekler ya da taşır (izin düğmesi açıksa), çalışma kâğıdı ve test hazırlar, web’de araştırır. Her değişiklik önce önizleme kartı olarak gelir; “Uygula”ya basmadan hiçbir şey değişmez.',
  },
  {
    question: 'Ders nasıl eklenir?',
    answer:
      'Dersler › “Ders ekle” ile adını yazman yeter; konuları dersin sayfasında “Konu ekle” ile yapıştırırsın. İzlencen varsa Ayarlar › Dersler ve dönem › İzlence yükle’den PDF’ini seç; ders, haftalık konular ve sınav tarihleri kendiliğinden çıkar.',
  },
  {
    question: 'Görev nasıl eklenir?',
    answer: 'Bugün, Hafta ya da ders sayfasındaki “Görev ekle” ile. Konu seçmezsen görev dersin geneline yazılır; ödevse teslim gününü ver, iş teslime kadarki günlere paylaştırılır.',
  },
  {
    question: 'Bir bölümü nasıl kapatırım ya da açarım?',
    answer: 'Ayarlar › Görünüm ve bildirimler › Kullandığın bölümler. Kapattığın bölüm menüden kalkar, arka planda da durur: onun için görev ya da hatırlatma çıkmaz, bağlı yapay zekâ da “bu bölüm kapalı” cevabını alır. Verilerin silinmez, istediğin zaman geri açarsın.',
  },
  {
    question: 'Konu başına çıkan görevler bana uymuyor, değiştirebilir miyim?',
    answer: `Ayarlar › Planlama › Çalışma düzeni (${settings('studyStyle')}). Üç düzen var: ${STUDY_STYLES.map((style) => `“${STUDY_STYLE[style].name}”`).join(', ')}. Yeni düzen bir sonraki planla başlar; bitirdiğin konular bitmiş kalır, yarım konularda yaptığın adımlar sayılır.`,
  },
  {
    question: 'Yanlış bir planı ya da değerlendirmeyi nasıl geri alırım?',
    answer: 'Hesap menüsündeki Geçmiş’te “Planlar” ya da “Değerlendirmeler” sekmesinden geri al. Asistanın yaptığı bir değişiklik kendi kartından da geri alınır.',
  },
  {
    question: 'Sınav ekledim ama konuları bağlanmadı.',
    answer: 'Sınavın sayfasını aç (Dersler › ders › sınav) ve kapsadığı konuları seç. Günlük değerlendirmeye “vize 1 ilk beş haftayı kapsıyor” yazmak da olur.',
  },
  {
    question: 'Yapay zekâ anahtarını nereden alırım?',
    answer:
      'openrouter.ai’de hesap aç, Keys sayfasında yeni bir anahtar oluştur (sk-or- ile başlar, yalnızca bir kez gösterilir) ve Ayarlar › Gelişmiş › Yapay zekâ anahtarı’na yapıştır. Masraf senin OpenRouter hesabından düşer; ücretsiz modeller için de bir anahtar gerekir.',
  },
  {
    question: 'Anahtar girmezsem ne olur?',
    answer:
      'Uygulamanın temeli çalışır: ders, konu, sınav ve görev ekleme, “Haftayı planla”, sayaç, kartlar, dosyalar ve notlar. Yapay zekâ isteyenler (izlence okuma, değerlendirme, Asistan, Rehber) çalışmaz. Üyeliği dışarıdan bağlantıya izin veren bir yapay zekân (örneğin Claude) varsa onu Ayarlar › Gelişmiş › Dış yapay zekâ bağlantıları (MCP) altından bağlayabilirsin; ChatGPT’de bu her üyelikte yok.',
  },
  {
    question: 'Şifremi unuttum.',
    answer: 'Giriş ekranında “Şifremi unuttum”a bas; e-postana gelen bağlantıyla yeni şifre belirlersin. Giriş yapmışken Ayarlar › Hesap ve veriler › “Şifreyi değiştir”.',
  },
  {
    question: 'Bir şey bozuk ya da bir önerim var.',
    answer: 'Sağ üstteki hesap menüsü › “Bir şey mi ters gitti?”. Kısa bir not yaz; bulunduğun sayfa notla birlikte gider.',
  },
  {
    question: 'Bir günü boşaltmak ya da işleri ertelemek istiyorum.',
    answer: 'Günlük değerlendirmeye yaz (“cumadan pazartesiye kadar yokum”) ya da asistanda / menüsünden “Günü boşalt”. Tek bir işi Bugün’de satırına dokunup “Yarına bırak” ile ertelersin; gecikenler için üstteki uyarıda “Gözden geçir”.',
  },
];

/** A page is there unless its part of the app is hidden. */
export function guidePageShown(page: GuidePage, hidden: readonly string[]): boolean {
  return !page.module || !hidden.includes(page.module);
}

const DYNAMIC_PAGE = /^\/(tasks|topics|exams|courses|assistant|files|documents|quizzes|notes|projects)\/[^/]+/;

/** The page a pathname is on, for "bu sayfa ne işe yarıyor"; null for an address the guide does not know. */
export function guidePageFor(pathname: string): GuidePage | null {
  const clean = pathname.split(/[?#]/)[0] || '/';
  const dynamic = DYNAMIC_PAGE.exec(clean)?.[1];
  const byId = (id: string) => GUIDE_PAGES.find((page) => page.id === id) ?? null;
  switch (dynamic) {
    case 'tasks':
      return byId('task');
    case 'topics':
    case 'exams':
    case 'courses':
      return byId('courses');
    case 'assistant':
    case 'documents':
    case 'quizzes':
      return byId('assistant');
    case 'files':
      return byId('files');
    case 'notes':
      return byId('notes');
    case 'projects':
      return clean.startsWith('/projects/day') ? byId('day') : byId('projects');
  }
  if (clean === '/') return byId('today');
  // The longest path the address starts with: /mas/weekly is MAS, /cards/review is Kartlar.
  return (
    [...GUIDE_PAGES]
      .filter((page) => page.path !== '/' && (clean === page.path || clean.startsWith(`${page.path}/`)))
      .sort((a, b) => b.path.length - a.path.length)[0] ?? null
  );
}

/**
 * The guide as Rehber reads it, for this student: the parts they hid (and
 * where they are turned back on), every page they have, and the common
 * questions.
 */
export function guideText(hidden: readonly string[]): string {
  const pages = GUIDE_PAGES.filter((page) => guidePageShown(page, hidden));
  const off = GUIDE_PAGES.filter((page) => !guidePageShown(page, hidden));
  // Parts without a page of their own: a button, a connection, the review tasks.
  const paged = new Set(GUIDE_PAGES.map((page) => page.module));
  const offParts = hidden.filter(isAppModuleId).filter((module) => module !== 'spaced_review' && !paged.has(module));
  const where = `Ayarlar › Görünüm ve bildirimler › Kullandığın bölümler (${settings('modules')})`;
  const closed = [
    ...(off.length === 0 ? [] : [`Bu öğrencide kapalı duran sayfalar: ${off.map((page) => page.title).join(', ')}. Açmak için ${where}.`]),
    ...(offParts.length === 0
      ? []
      : [`Bu öğrencide kapalı duran parçalar: ${offParts.map((module) => APP_MODULE_LABELS[module]).join(', ')}. Açmak için ${where}.`]),
    ...(isModuleOpen(hidden, 'spaced_review')
      ? []
      : [`Aralıklı tekrar kapalı: bu öğrenciye tekrar görevi ve tekrar hatırlatması çıkmaz. Açmak için ${where}.`]),
  ];
  return [
    'BÖLÜMLER',
    ...(closed.length === 0 ? ['Bütün bölümler açık.'] : closed),
    '',
    'SAYFALAR',
    ...pages.flatMap((page) => [
      `## ${page.title} — ${page.menu}${page.id === 'task' ? '' : ` — ${page.path}`}`,
      page.summary,
      ...page.howTo.map((line) => `- ${line}`),
    ]),
    '',
    'SIK SORULANLAR',
    ...GUIDE_FAQ.flatMap((item) => [`S: ${item.question}`, `C: ${item.answer}`]),
  ].join('\n');
}
