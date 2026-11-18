import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import type { GmailThreadMeta } from '../_shared/domain/mas.ts';
import { HttpError, LlmError } from '../_shared/errors.ts';
import type { LlmProvider, StructuredRequest, StructuredResult } from '../_shared/llm/provider.ts';
import {
  accessToken,
  consentUrl,
  exchangeCode,
  type Fetch,
  GMAIL_SCOPE,
  GmailAuthRevoked,
  threadMeta,
} from './gmail.ts';
import { alertRow, type KnownAlert, type RadarDeps, scanInbox, triagePrompt } from './radar.ts';

const ME = 'ben@gmail.com';
const NOW = new Date('2026-10-23T09:00:00Z');

const msg = (id: string, from: string, hoursAgo: number, labels: string[] = ['INBOX', 'CATEGORY_PERSONAL'], subject = 'Konu') => ({
  id,
  labelIds: labels,
  internalDate: String(NOW.getTime() - hoursAgo * 3_600_000),
  snippet: `${subject} hakkında`,
  from,
  subject,
});

const THREADS: GmailThreadMeta[] = [
  // A teacher waiting on an answer.
  { id: 'th-hoca', messages: [msg('m1', 'Hoca <hoca@uni.edu>', 5, ['INBOX', 'UNREAD'], 'Proje teslimi')] },
  // A newsletter: the model is expected to leave it out.
  { id: 'th-bulten', messages: [msg('m2', 'Bülten <news@shop.com>', 20, ['INBOX'], 'Haftanın fırsatları')] },
  // Answered by the student: never shown.
  { id: 'th-cevap', messages: [msg('m3', 'Arkadaş <a@b.c>', 30), msg('m4', ME, 2, ['SENT'])] },
  // Already dismissed on the radar: never shown again.
  { id: 'th-eski', messages: [msg('m5', 'Bölüm <bolum@uni.edu>', 40)] },
  // Pending on the radar, and the student has since answered: taken off.
  { id: 'th-bekleyen', messages: [msg('m6', 'Ofis <ofis@uni.edu>', 50), msg('m7', ME, 1, ['SENT'])] },
];

function scripted(answer: (request: StructuredRequest<unknown>) => unknown) {
  const asked: StructuredRequest<unknown>[] = [];
  const provider: LlmProvider = {
    name: 'openrouter',
    generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
      asked.push(request as StructuredRequest<unknown>);
      return Promise.resolve({ data: request.schema.parse(answer(request as StructuredRequest<unknown>)), model: 'test/model', outputTokens: 5 });
    },
  };
  return { provider, asked };
}

function deps(provider: LlmProvider, known: KnownAlert[] = []) {
  const written: { dismissed: string[]; inserted: string[] } = { dismissed: [], inserted: [] };
  const d: RadarDeps = {
    gmail: {
      email: () => Promise.resolve(ME),
      threadIds: (max) => Promise.resolve(THREADS.slice(0, max).map((thread) => thread.id)),
      threads: (ids) => Promise.resolve(THREADS.filter((thread) => ids.includes(thread.id))),
    },
    store: {
      known: (ids) => Promise.resolve(known.filter((alert) => ids.includes(alert.threadId))),
      dismissAnswered: (ids) => {
        written.dismissed.push(...ids);
        return Promise.resolve(ids.length);
      },
      insert: (picks) => {
        written.inserted.push(...picks.map((pick) => pick.candidate.threadId));
        return Promise.resolve(picks.length);
      },
    },
    llm: () => provider,
    log: { info: () => undefined, error: () => undefined },
    now: NOW,
  };
  return { d, written };
}

const KNOWN: KnownAlert[] = [
  { id: 'r-eski', threadId: 'th-eski', status: 'dismissed' },
  { id: 'r-bekleyen', threadId: 'th-bekleyen', status: 'pending' },
];

Deno.test('tarama: yalnızca yanıt bekleyen yeni diziler modele gider, K… tutamacıyla', async () => {
  const model = scripted(() => ({
    picks: [
      { handle: 'K1', category: 'needs_reply', summary: 'Hoca proje teslim tarihini onaylamanı bekliyor.' },
      { handle: 'K7', category: 'important_unread', summary: 'Uydurma tutamaç.' },
    ],
  }));
  const { d, written } = deps(model.provider, KNOWN);
  const result = await scanInbox(d);

  assertEquals(result, { scanned: 5, candidates: 2, answered: 1, added: 1, skipped: null });
  assertEquals(written.dismissed, ['r-bekleyen']);
  assertEquals(written.inserted, ['th-hoca']);

  const prompt = model.asked[0]!.user;
  assertEquals(prompt.includes('<mail handle="K1">Hoca <hoca@uni.edu> | Proje teslimi | 5 saat önce | okunmadı'), true);
  assertEquals(prompt.includes('<mail handle="K2">Bülten'), true);
  // Gmail's own ids never reach the model; answered and dismissed threads are not shown.
  for (const hidden of ['th-hoca', 'm1', 'Arkadaş', 'Bölüm', 'Ofis']) assertEquals(prompt.includes(hidden), false, hidden);
  assertEquals(model.asked[0]!.schemaName, 'radar_triage');
});

Deno.test('tarama: yeni aday yoksa model çağrılmaz', async () => {
  const model = scripted(() => ({ picks: [] }));
  const known: KnownAlert[] = [
    ...KNOWN,
    { id: 'r-hoca', threadId: 'th-hoca', status: 'converted' },
    { id: 'r-bulten', threadId: 'th-bulten', status: 'pending' },
  ];
  const { d, written } = deps(model.provider, known);
  const result = await scanInbox(d);
  assertEquals(result.skipped, 'no_candidates');
  assertEquals(result.added, 0);
  assertEquals(model.asked.length, 0);
  assertEquals(written.inserted, []);
});

Deno.test('tarama: model düşerse hiçbir uyarı yazılmaz, cevaplanmış olan yine kapanır', async () => {
  const failing: LlmProvider = {
    name: 'openrouter',
    generateStructured: () => Promise.reject(new LlmError('unavailable', 'timeout')),
  };
  const { d, written } = deps(failing, KNOWN);
  const result = await scanInbox(d);
  assertEquals(result.skipped, 'model_failed');
  assertEquals(result.answered, 1);
  assertEquals(written.inserted, []);
});

Deno.test('uyarı satırı sütun sınırlarına sığar', () => {
  const row = alertRow('u-1', {
    candidate: {
      threadId: 't'.repeat(80),
      messageId: 'm',
      sender: 's',
      subject: 'x'.repeat(700),
      snippet: 'y',
      receivedAt: NOW.toISOString(),
      unread: true,
    },
    category: 'important_unread',
    summary: 'z'.repeat(400),
  });
  assertEquals(row.gmail_thread_id.length, 64);
  assertEquals(row.subject.length <= 500, true);
  assertEquals(row.ai_summary.length <= 300, true);
});

Deno.test('istemde yalnızca 25 aday', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({
    threadId: `t${i}`,
    messageId: `m${i}`,
    sender: 'a@b.c',
    subject: `Konu ${i}`,
    snippet: '...',
    receivedAt: NOW.toISOString(),
    unread: false,
  }));
  const { byHandle } = triagePrompt(many, NOW);
  assertEquals(byHandle.size, 25);
  assertEquals(byHandle.get('K25')?.threadId, 't24');
});

// ---------------------------------------------------------------------------
// Google: consent, token, metadata — read-only, never a body.
// ---------------------------------------------------------------------------

const client = { clientId: 'id.apps.googleusercontent.com', clientSecret: 'secret-value' };

function fakeFetch(routes: Record<string, (init?: RequestInit) => Response>): { fetcher: Fetch; calls: string[] } {
  const calls: string[] = [];
  const fetcher: Fetch = (input, init) => {
    calls.push(input);
    const route = Object.keys(routes).find((prefix) => input.startsWith(prefix));
    return Promise.resolve(route ? routes[route]!(init) : new Response('not found', { status: 404 }));
  };
  return { fetcher, calls };
}

Deno.test('onay ekranı yalnızca gmail.readonly ister ve kalıcı erişim talep eder', () => {
  const url = new URL(consentUrl(client, 'https://app.example/mas', 'state-123'));
  assertEquals(url.searchParams.get('scope'), GMAIL_SCOPE);
  assertEquals(url.searchParams.get('access_type'), 'offline');
  assertEquals(url.searchParams.get('prompt'), 'consent');
  assertEquals(url.searchParams.get('state'), 'state-123');
  assertEquals(url.searchParams.get('redirect_uri'), 'https://app.example/mas');
});

Deno.test('kod takası: okuma izni ve yenileme anahtarı şart', async () => {
  const ok = fakeFetch({
    'https://oauth2.googleapis.com/token': () =>
      Response.json({ access_token: 'at', refresh_token: 'rt', scope: GMAIL_SCOPE }),
  });
  assertEquals(await exchangeCode(ok.fetcher, client, 'code', 'https://app.example/mas'), { refreshToken: 'rt', accessToken: 'at' });

  const noRefresh = fakeFetch({ 'https://oauth2.googleapis.com/token': () => Response.json({ access_token: 'at', scope: GMAIL_SCOPE }) });
  await assertRejects(() => exchangeCode(noRefresh.fetcher, client, 'code', 'https://app.example/mas'), HttpError, 'kalıcı erişim');

  const wrongScope = fakeFetch({
    'https://oauth2.googleapis.com/token': () => Response.json({ access_token: 'at', refresh_token: 'rt', scope: 'openid email' }),
  });
  await assertRejects(() => exchangeCode(wrongScope.fetcher, client, 'code', 'https://app.example/mas'), HttpError, 'okuma izni');

  const badCode = fakeFetch({
    'https://oauth2.googleapis.com/token': () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
  });
  await assertRejects(() => exchangeCode(badCode.fetcher, client, 'code', 'https://app.example/mas'), HttpError, 'onay kodu');
});

Deno.test('geri alınmış erişim ayrı bir hata olarak gelir', async () => {
  const revoked = fakeFetch({
    'https://oauth2.googleapis.com/token': () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
  });
  await assertRejects(() => accessToken(revoked.fetcher, client, 'rt'), GmailAuthRevoked);
});

Deno.test('dizi başlıkları: yalnızca metadata istenir, gönderen ve konu okunur', async () => {
  const api = fakeFetch({
    'https://gmail.googleapis.com/gmail/v1/users/me/threads/th1': () =>
      Response.json({
        id: 'th1',
        messages: [
          {
            id: 'm1',
            labelIds: ['INBOX', 'UNREAD'],
            snippet: 'Merhaba',
            internalDate: '1700000000000',
            payload: { headers: [{ name: 'From', value: 'Hoca <h@u.edu>' }, { name: 'subject', value: 'Ödev' }] },
          },
          { id: 'm2' },
        ],
      }),
  });
  const thread = await threadMeta(api.fetcher, 'token', 'th1');
  assertEquals(thread.messages[0], {
    id: 'm1',
    labelIds: ['INBOX', 'UNREAD'],
    internalDate: '1700000000000',
    snippet: 'Merhaba',
    from: 'Hoca <h@u.edu>',
    subject: 'Ödev',
  });
  assertEquals(thread.messages[1]!.subject, '(konu yok)');
  assertEquals(api.calls[0]!.includes('format=metadata'), true);
  assertEquals(api.calls[0]!.includes('format=full'), false);
});
