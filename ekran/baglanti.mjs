// Bir yapay zekânın bağlantısı: eski sürümde kurulur, yeni sürümde aynı anahtar ve oturumla sürer.
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const { API_URL, ANON_KEY, OUT, ORNEK_SIFRE, RUNNER_TEMP } = process.env;
const SITE = 'http://127.0.0.1:3000';
const STATE = `${RUNNER_TEMP}/baglanti.json`;
const say = (line) => { console.log(line); appendFileSync(`${OUT}/baglanti.txt`, `${line}\n`); };
let failed = false;
const check = (ok, what, extra = '') => { if (!ok) failed = true; say(`${ok ? '✓' : '✗'} ${what}${extra ? ` | ${extra}` : ''}`); };

async function rpc(token, session, method, params) {
  const res = await fetch(`${API_URL}/functions/v1/mcp-server`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(session ? { 'Mcp-Session-Id': session } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }),
  });
  const text = await res.text();
  const data = (res.headers.get('content-type') ?? '').includes('event-stream') ? text.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean).at(-1) : text;
  let body = null; try { body = JSON.parse(data); } catch { say(`  okunamayan cevap ${res.status} (${method}): ${text.slice(0, 200)}`); }
  return { status: res.status, session: res.headers.get('mcp-session-id'), body, cors: res.headers.get('access-control-allow-origin') };
}
const tool = async (s, name, args = {}) => {
  const { status, body } = await rpc(s.access, s.session, 'tools/call', { name, arguments: args });
  const r = body?.result ?? {};
  return { status, isError: r.isError === true || !!body?.error, text: (r.content ?? []).map((c) => c.text ?? '').join('\n') || JSON.stringify(body?.error ?? body), s: r.structuredContent ?? {} };
};
const initialize = (token) => rpc(token, null, 'initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-ai', version: '1.0' }, capabilities: {} });
const rest = async (path, init = {}) => {
  const login = await fetch(`${API_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'deniz@ornek.test', password: ORNEK_SIFRE }) }).then((r) => r.json());
  const res = await fetch(`${API_URL}/rest/v1/${path}`, { ...init, headers: { apikey: ANON_KEY, Authorization: `Bearer ${login.access_token}`, 'Content-Type': 'application/json', ...init.headers } });
  return res.json();
};

/** Kayıt, izin sayfası ve anahtar: Claude'un yaptığı adımlar. İzin ekranının görüntüsü alınır. */
async function connect(name, shot) {
  const meta = await fetch(`${API_URL}/functions/v1/mcp-server/.well-known/oauth-protected-resource`).then((r) => r.json());
  say(`  kaynak: ${meta.resource_name} | ${meta.resource} | ${meta.authorization_servers}`);
  const auth = `${API_URL}/auth/v1`;
  const redirect = 'http://127.0.0.1:8899/geri';
  const client = await fetch(`${auth}/oauth/clients/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }) }).then((r) => r.json());
  if (!client.client_id) throw new Error(`kayıt: ${JSON.stringify(client)}`);
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 's1' });
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
  let code = null;
  await page.route(`${redirect}**`, (route) => { code = new URL(route.request().url()).searchParams.get('code'); return route.fulfill({ body: 'tamam' }); });
  await page.goto(`${auth}/oauth/authorize?${query}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  if (await page.getByLabel('Şifre', { exact: true }).count()) {
    await page.getByLabel('E-posta').fill('deniz@ornek.test');
    await page.getByLabel('Şifre', { exact: true }).fill(ORNEK_SIFRE);
    await page.locator('form').getByRole('button', { name: 'Giriş yap', exact: true }).first().click();
  }
  const allow = page.getByRole('button', { name: 'İzin ver' });
  await allow.waitFor({ timeout: 30_000 }).catch(async (error) => { await page.screenshot({ path: `${OUT}/${shot}-hata.png` }); throw error; });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${OUT}/${shot}.png` });
  appendFileSync(`${OUT}/metin-${process.env.AD}.txt`, `\n### izin sayfası | ${await page.title()}\n${await page.locator('body').innerText()}\n`);
  await allow.click();
  for (let i = 0; i < 40 && !code; i++) await page.waitForTimeout(250);
  await browser.close();
  if (!code) throw new Error('izin sonrası kod gelmedi');
  const tokens = await fetch(`${auth}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: redirect, code_verifier: verifier }) }).then((r) => r.json());
  if (!tokens.access_token) throw new Error(`anahtar: ${JSON.stringify(tokens)}`);
  return { clientId: client.client_id, access: tokens.access_token, refresh: tokens.refresh_token };
}

if (process.argv[2] === 'eski') {
  say('== Yayındaki sürüm: bağlantı kurulur');
  const s = await connect('Claude', 'izin-eski');
  const init = await initialize(s.access);
  s.session = init.session;
  check(init.status === 200 && !!s.session, 'bağlandı', JSON.stringify(init.body?.result?.serverInfo));
  s.tools = (await rpc(s.access, s.session, 'tools/list')).body.result.tools.map((t) => t.name);
  const state = await tool(s, 'get_state');
  check(!state.isError, 'durumu okudu', `${state.text.length} harf, ${s.tools.length} araç`);
  const handoff = await rest('rpc/create_mcp_handoff', { method: 'POST', body: JSON.stringify({ p_request: 'Newton yasalarını kısaca anlat', p_refs: [] }) });
  s.code = handoff[0]?.code;
  check(!!s.code, 'site bir soru devretti');
  s.threads = (await rest('assistant_threads?select=id&outside_client=not.is.null')).length;
  say(`  yapay zekânın kaydı: ${s.threads}`);
  writeFileSync(STATE, JSON.stringify(s));
} else if (process.argv[2] === 'izin') {
  say('== Bu sürümün sitesinde yeni bir bağlantı');
  const s = await connect('ChatGPT', 'izin-yeni');
  const init = await initialize(s.access);
  check(init.status === 200 && !(await tool({ ...s, session: init.session }, 'get_state')).isError, 'yeni bağlanan okuyabiliyor');
} else {
  if (!existsSync(STATE)) throw new Error('eski sürümde bağlantı kurulamadı');
  const s = JSON.parse(readFileSync(STATE, 'utf8'));
  say('== Bu sürüm, site daha eskiyken: aynı anahtar, aynı oturum');
  const list = await rpc(s.access, s.session, 'tools/list');
  const names = (list.body?.result?.tools ?? []).map((t) => t.name);
  check(JSON.stringify(names) === JSON.stringify(s.tools), 'araçların adı ve sırası aynı', `${names.length}`);
  const state = await tool(s, 'get_state');
  check(!state.isError, 'eski oturum durumu okuyor', state.isError ? state.text.slice(0, 300) : `${state.text.length} harf`);
  const open = await tool(s, 'open_handoff', { code: s.code });
  check(!open.isError && open.text.includes('Newton yasalarını'), 'eski sürümde verilen "Tekrar devri" kodu açılıyor', open.text.split('\n')[0]);
  const note = await tool(s, 'create_note', { title: 'Yayından sonra yazılan not', markdown: 'Bağlantı yazabiliyor.' });
  check(!note.isError, 'yazabiliyor (not)', note.text.slice(0, 200).replace(/\n/g, ' / '));

  const init = await initialize(s.access);
  check(init.status === 200 && init.body?.result?.serverInfo?.name === 'tekrar', 'yeni sohbet açılıyor', JSON.stringify(init.body?.result?.serverInfo));
  say(`  rehberin ilk satırı: ${init.body?.result?.instructions?.split('\n')[0]}`);
  const fresh = { ...s, session: init.session };
  const again = await tool(fresh, 'get_state', { sections: ['exams'] });
  check(!again.isError, 'yeni sohbet durumu okuyor');
  const guide = await rpc(s.access, init.session, 'resources/read', { uri: 'tekrar://guide' });
  check((guide.body?.result?.contents?.[0]?.text ?? '').includes('Rondelet'), 'tekrar://guide okunuyor ve Rondelet diyor');

  const renewed = await fetch(`${API_URL}/auth/v1/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: s.refresh, client_id: s.clientId }) }).then((r) => r.json());
  check(!!renewed.access_token, 'süresi dolan anahtar kendiliğinden yenileniyor', renewed.access_token ? '' : JSON.stringify(renewed));
  if (renewed.access_token) {
    s.access = renewed.access_token; s.refresh = renewed.refresh_token;
    check(!(await tool(s, 'get_state', { sections: ['exams'] })).isError, 'yenilenen anahtarla okuyor');
  }
  const rows = await rest('mcp_connections?select=client_id,client_name,can_write');
  check(rows.length === 1, 'bağlantı listesinde tek satır, yeniden bağlanmak gerekmedi', JSON.stringify(rows));

  // Belge: tuvalde açılan ve kütüphaneye kaydedilen.
  const topics = await rest('topics?select=id&title=eq.Newton%20yasalar%C4%B1');
  const topic = `K${topics[0].id.slice(0, 8)}`;
  const doc = await tool(s, 'create_study_material', { kind: 'summary', topics: [topic], brief: 'Kısa özet', content: { title: 'Newton yasaları: özet', markdown: `## Üç yasa\n\n1. Eylemsizlik\n2. $F = ma$\n3. Etki ve tepki\n\n${'Sürtünmeli yüzeyde normal kuvveti her seferinde yeniden hesapla. '.repeat(90)}` } });
  check(!doc.isError, 'belge yazıldı', doc.text.slice(0, 160).replace(/\n/g, ' / '));
  const saved = await tool(s, 'save_document', { document: doc.s.document, topic });
  check(!saved.isError, 'belge kütüphaneye kaydedildi', saved.text.slice(0, 200).replace(/\n/g, ' / '));
  writeFileSync(STATE, JSON.stringify(s));
}
if (failed) process.exitCode = 1;
