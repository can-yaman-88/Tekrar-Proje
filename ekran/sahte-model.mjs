// Denemelerin beklediği sahte yapay zekâ: sıraya konan cevapları verir, gelen istekleri saklar.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const fallback = process.env.VARSAYILAN ? readFileSync(process.env.VARSAYILAN, 'utf8') : undefined;
let queue = []; let calls = [];
createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c)).on('end', () => {
    const send = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    const body = (() => { try { return JSON.parse(raw || '{}'); } catch { return {}; } })();
    console.log(req.method, req.url, queue.length);
    if (req.url === '/__reset') { queue = []; calls = []; return send({ ok: true }); }
    if (req.url === '/__queue') { queue.push(...(body.contents ?? [body.content])); return send({ queued: queue.length }); }
    if (req.url === '/__calls') return send({ calls, queued: queue.length });
    calls.push(body);
    const content = queue.shift() ?? fallback;
    if (content === undefined) return send({ error: { message: 'sırada cevap yok' } }, 400);
    send({ id: 'x', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  });
}).listen(56699, '0.0.0.0');
