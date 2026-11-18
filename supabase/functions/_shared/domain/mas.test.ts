import { assertEquals } from 'jsr:@std/assert@1';
import {
  cleanAssistDraft,
  cleanScratchDraft,
  cleanAssistReply,
  cleanRadarPicks,
  clampMasMinutes,
  dayPulse,
  decodeEntities,
  defaultConsumesCapacity,
  emailOf,
  gmailThreadUrl,
  type GmailThreadMeta,
  isAnsweredByMe,
  radarCandidates,
  scratchFallback,
  titleKey,
  type RadarCandidate,
} from './mas.ts';

Deno.test('MAS dakikası 15 varsayılır, 5–480 arasına kırpılır', () => {
  assertEquals(clampMasMinutes(null), 15);
  assertEquals(clampMasMinutes(Number.NaN), 15);
  assertEquals(clampMasMinutes(2), 5);
  assertEquals(clampMasMinutes(1000), 480);
  assertEquals(clampMasMinutes(44.6), 45);
});

Deno.test('kapasiteden düşme varsayılanı projeye bağlı', () => {
  assertEquals(defaultConsumesCapacity('p1'), true);
  assertEquals(defaultConsumesCapacity(null), false);
});

Deno.test('Günün Nabzı: akademik + MAS derin iş + kalan boşluk, rutin iş ayrı', () => {
  const pulse = dayPulse({
    date: '2026-10-23',
    capacityMinutes: 180,
    academicMinutes: 90,
    masTasks: [
      { scheduledDate: '2026-10-23', estimatedMinutes: 60, consumesCapacity: true, status: 'todo' },
      { scheduledDate: '2026-10-23', estimatedMinutes: 15, consumesCapacity: false, status: 'todo' },
      { scheduledDate: '2026-10-23', estimatedMinutes: 10, consumesCapacity: false, status: 'done' },
      { scheduledDate: '2026-10-23', estimatedMinutes: 60, consumesCapacity: true, status: 'skipped' },
      { scheduledDate: '2026-10-24', estimatedMinutes: 60, consumesCapacity: true, status: 'todo' },
    ],
  });
  assertEquals(pulse, {
    capacityMinutes: 180,
    academicMinutes: 90,
    deepMinutes: 60,
    freeMinutes: 30,
    overMinutes: 0,
    routineCount: 1,
    routineMinutes: 15,
  });
});

Deno.test('Günün Nabzı dolu günde aşımı söyler, boşluğu sıfırda tutar', () => {
  const pulse = dayPulse({
    date: '2026-10-23',
    capacityMinutes: 60,
    academicMinutes: 50,
    masTasks: [{ scheduledDate: '2026-10-23', estimatedMinutes: 30, consumesCapacity: true, status: 'done' }],
  });
  assertEquals(pulse.freeMinutes, 0);
  assertEquals(pulse.overMinutes, 20);
});

const message = (
  id: string,
  from: string,
  at: number,
  labels: string[] = ['INBOX'],
  subject = 'Konu',
) => ({ id, labelIds: labels, internalDate: String(at), snippet: 'Merhaba &amp; selam', from, subject });

Deno.test('son sözü öğrenci söylediyse dizi yanıtlanmış sayılır', () => {
  const me = 'ben@gmail.com';
  const waiting: GmailThreadMeta = { id: 't1', messages: [message('m1', 'Hoca <hoca@uni.edu>', 1)] };
  const answered: GmailThreadMeta = {
    id: 't2',
    messages: [message('m1', 'Hoca <hoca@uni.edu>', 1), message('m2', 'Ben <ben@gmail.com>', 2, ['SENT'])],
  };
  // Taslak gönderilmiş bir yanıt değildir.
  const drafted: GmailThreadMeta = {
    id: 't3',
    messages: [message('m1', 'Hoca <hoca@uni.edu>', 1), message('m2', 'Ben <ben@gmail.com>', 2, ['DRAFT'])],
  };
  // Başka bir cihazdan, SENT etiketi olmadan ama öğrencinin adresinden.
  const fromMe: GmailThreadMeta = { id: 't4', messages: [message('m1', 'BEN@gmail.com', 3)] };
  assertEquals(isAnsweredByMe(waiting, me), false);
  assertEquals(isAnsweredByMe(answered, me), true);
  assertEquals(isAnsweredByMe(drafted, me), false);
  assertEquals(isAnsweredByMe(fromMe, me), true);
});

Deno.test('aday listesi: yanıtlanmış ve radarda zaten olan diziler elenir', () => {
  const threads: GmailThreadMeta[] = [
    { id: 'a', messages: [message('a1', 'Hoca <hoca@uni.edu>', 1_700_000_000_000, ['INBOX', 'UNREAD'], 'Proje')] },
    { id: 'b', messages: [message('b1', 'X <x@y.z>', 1), message('b2', 'ben@gmail.com', 2, ['SENT'])] },
    { id: 'c', messages: [message('c1', 'Bölüm <bolum@uni.edu>', 1)] },
  ];
  const candidates = radarCandidates(threads, 'ben@gmail.com', new Set(['c']));
  assertEquals(candidates.map((c) => c.threadId), ['a']);
  assertEquals(candidates[0]!.unread, true);
  assertEquals(candidates[0]!.snippet, 'Merhaba & selam');
  assertEquals(candidates[0]!.receivedAt, new Date(1_700_000_000_000).toISOString());
});

Deno.test('gönderici adresi ve HTML varlıkları çözülür', () => {
  assertEquals(emailOf('Ayşe Yılmaz <Ayse@Uni.edu>'), 'ayse@uni.edu');
  assertEquals(emailOf('ayse@uni.edu'), 'ayse@uni.edu');
  assertEquals(decodeEntities('Hoca&#39;nın &quot;notu&quot;'), 'Hoca\'nın "notu"');
});

Deno.test('modelin seçimi: bilinmeyen tutamaç ve tekrar atılır, özet kırpılır', () => {
  const candidate: RadarCandidate = {
    threadId: 't',
    messageId: 'm',
    sender: 's',
    subject: 'Proje',
    snippet: '...',
    receivedAt: '2026-10-23T08:00:00.000Z',
    unread: true,
  };
  const picks = cleanRadarPicks(
    {
      picks: [
        { handle: 'K1', category: 'needs_reply', summary: 'Hoca  teslim\ntarihini soruyor.' },
        { handle: '[k1]', category: 'important_unread', summary: 'tekrar' },
        { handle: 'K9', category: 'needs_reply', summary: 'uydurma' },
        { handle: 'K2', category: 'important_unread', summary: ' ' },
      ],
    },
    new Map([
      ['K1', candidate],
      ['K2', { ...candidate, threadId: 't2' }],
    ]),
  );
  assertEquals(picks.length, 1);
  assertEquals(picks[0]!.summary, 'Hoca teslim tarihini soruyor.');
  assertEquals(picks[0]!.category, 'needs_reply');
});

Deno.test('Gmail bağlantısı doğru hesabı açar', () => {
  assertEquals(gmailThreadUrl('18c2f'), 'https://mail.google.com/mail/u/0/#all/18c2f');
  assertEquals(gmailThreadUrl('18c2f', 'ben@gmail.com'), 'https://mail.google.com/mail/u/?authuser=ben%40gmail.com#all/18c2f');
});

Deno.test('komut kutusu: öneriler kodla sınırlanır, akademik görev taşınamaz', () => {
  const proposals = cleanAssistDraft(
    {
      reply: 'Tamam.',
      newTasks: [
        { title: '  Landing sayfası  ', projectHandle: 'P1', milestoneHandle: null, inDays: 1, minutes: 900, consumesCapacity: null },
        { title: 'Market', projectHandle: null, milestoneHandle: null, inDays: null, minutes: null, consumesCapacity: null },
        { title: 'Bilinmeyen proje', projectHandle: 'P7', milestoneHandle: 'W9', inDays: 400, minutes: 30, consumesCapacity: true },
        { title: '   ', projectHandle: null, milestoneHandle: null, inDays: 0, minutes: 10, consumesCapacity: null },
        // W1'e hizmet eden görev: hedefin projesini alır, derin iştir.
        { title: 'İletişim formu', projectHandle: null, milestoneHandle: '[w1]', inDays: 2, minutes: 60, consumesCapacity: null },
      ],
      moves: [
        { taskHandle: 'G1', inDays: 2 },
        { taskHandle: 'G1', inDays: 3 },
        // Akademik T… tutamacı MAS listesinde yok: düşer.
        { taskHandle: 'T1', inDays: 1 },
        // Zaten o gündeyse öneri olmaz.
        { taskHandle: 'G2', inDays: 0 },
      ],
    },
    {
      today: '2026-10-23',
      projectByHandle: new Map([['P1', { id: 'p-1', title: 'Portfolyo' }]]),
      openTaskByHandle: new Map([
        ['G1', { id: 'g-1', title: 'Logo', scheduledDate: '2026-10-23' }],
        ['G2', { id: 'g-2', title: 'Fatura', scheduledDate: '2026-10-23' }],
      ]),
      milestoneByHandle: new Map([['W1', { id: 'w-1', title: 'Site yayında', projectId: 'p-1', projectTitle: 'Portfolyo' }]]),
    },
  );
  assertEquals(proposals, [
    {
      kind: 'new_task',
      title: 'Landing sayfası',
      projectId: 'p-1',
      projectTitle: 'Portfolyo',
      scheduledDate: '2026-10-24',
      estimatedMinutes: 480,
      consumesCapacity: true,
      milestoneId: null,
      milestoneTitle: null,
    },
    {
      kind: 'new_task',
      title: 'Market',
      projectId: null,
      projectTitle: null,
      scheduledDate: null,
      estimatedMinutes: 15,
      consumesCapacity: false,
      milestoneId: null,
      milestoneTitle: null,
    },
    {
      kind: 'new_task',
      title: 'Bilinmeyen proje',
      projectId: null,
      projectTitle: null,
      scheduledDate: '2026-12-22',
      estimatedMinutes: 30,
      consumesCapacity: true,
      milestoneId: null,
      milestoneTitle: null,
    },
    {
      kind: 'new_task',
      title: 'İletişim formu',
      projectId: 'p-1',
      projectTitle: 'Portfolyo',
      scheduledDate: '2026-10-25',
      estimatedMinutes: 60,
      consumesCapacity: true,
      milestoneId: 'w-1',
      milestoneTitle: 'Site yayında',
    },
    { kind: 'move_task', taskId: 'g-1', taskTitle: 'Logo', scheduledDate: '2026-10-25' },
  ]);
});

Deno.test('boş cevap yerine hiçbir şey', () => {
  assertEquals(cleanAssistReply('  '), null);
  assertEquals(cleanAssistReply('Yarın  Fizik vizen var.'), 'Yarın Fizik vizen var.');
});

Deno.test('karalama defteri, model yokken: yalnızca açık kutular ve TODO satırları görev olur', () => {
  const text = [
    '# Auth',
    'Token yenileme düzeldi.',
    '- [x] Giriş sayfası',
    '- [ ] Oturum testlerini yaz (45 dk)',
    '* [ ] Deploy betiğini sadeleştir ~1,5 sa',
    'TODO: README güncelle',
    '- [ ] Oturum testlerini yaz',
    '- [ ] Mevcut iş',
  ].join('\n');
  assertEquals(scratchFallback(text, ['mevcut İŞ']), [
    { title: 'Oturum testlerini yaz', minutes: 45, pageId: null, note: null },
    { title: 'Deploy betiğini sadeleştir', minutes: 90, pageId: null, note: null },
    { title: 'README güncelle', minutes: 15, pageId: null, note: null },
  ]);
  assertEquals(titleKey('  Şık Ölçüm-Testi! '), 'sik olcum testi');
});

Deno.test('karalama defteri, modelden: tekrar yok, dakika sınırda, sayfa yalnızca verilen numarayla', () => {
  const pages = [{ id: 'p-1' }, { id: 'p-2' }];
  const kept = cleanScratchDraft(
    {
      tasks: [
        { title: 'Oturum testlerini yaz', minutes: 45, pageNumber: 2, note: 'session.test.ts dosyasında' },
        { title: 'oturum testlerini YAZ', minutes: 30, pageNumber: null, note: null },
        { title: 'Zaten var olan iş', minutes: 30, pageNumber: null, note: null },
        { title: 'Dev görev', minutes: 9999, pageNumber: 7, note: 'x' },
        { title: 'Süresiz', minutes: null, pageNumber: 0, note: null },
        { title: ' ', minutes: 10, pageNumber: null, note: null },
      ],
    },
    pages,
    ['Zaten var olan iş'],
  );
  assertEquals(kept, [
    { title: 'Oturum testlerini yaz', minutes: 45, pageId: 'p-2', note: 'session.test.ts dosyasında' },
    { title: 'Dev görev', minutes: 480, pageId: null, note: null },
    { title: 'Süresiz', minutes: 30, pageId: null, note: null },
  ]);
});
