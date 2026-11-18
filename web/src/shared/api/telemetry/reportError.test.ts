import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
const getSession = vi.fn();
let devBuild = false;

vi.mock('../supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpc(...args) as unknown,
    auth: { getSession: () => getSession() as unknown },
  },
}));

vi.mock('../../config/app', () => ({
  APP_VERSION: '9.9.9',
  PLATFORM: 'web',
  isDevBuild: () => devBuild,
}));

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * A fresh module per test: the per-page cap starts over, as on a new page
 * load. AppError comes from the same fresh graph, or `instanceof` would fail.
 */
async function loadTelemetry() {
  vi.resetModules();
  const [telemetry, { AppError }] = await Promise.all([import('./reportError'), import('../../lib/errors')]);
  return { ...telemetry, AppError };
}

describe('reportError', () => {
  beforeEach(() => {
    devBuild = false;
    window.localStorage.clear();
    rpc.mockReset().mockResolvedValue({ data: true, error: null });
    getSession.mockReset().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sunucu ve bilinmeyen hataları nerede olduklarıyla gönderir', async () => {
    const { reportError, AppError } = await loadTelemetry();
    reportError(new AppError('server', 'boom', { cause: { operation: 'profiles.get', code: 'XX000' } }), {
      source: 'query',
      where: '["profile","me"]',
    });
    await flush();

    expect(rpc).toHaveBeenCalledTimes(1);
    const [name, args] = rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(name).toBe('report_app_error');
    expect(args).toMatchObject({ p_kind: 'server', p_message: 'boom', p_platform: 'web', p_app_version: '9.9.9' });
    expect(args.p_detail).toMatchObject({
      source: 'query',
      where: '["profile","me"]',
      operation: 'profiles.get',
      code: 'XX000',
      route: '/',
    });
  });

  it('beklenen hataları göndermez', async () => {
    const { reportError, AppError } = await loadTelemetry();
    for (const kind of ['network', 'validation', 'unauthorized', 'not_found', 'conflict', 'rate_limited'] as const) {
      reportError(new AppError(kind, kind), { source: 'mutation' });
    }
    await flush();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('Edge Function hatalarını fonksiyonun kendisine bırakır', async () => {
    const { reportError, AppError } = await loadTelemetry();
    reportError(new AppError('server', 'llm down', { requestId: 'req-1' }), { source: 'mutation' });
    await flush();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('aynı hatayı 10 dakikada bir kez gönderir', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-15T10:00:00Z'));
    const { reportError, DEDUPE_MS } = await loadTelemetry();

    reportError(new Error('same'), { source: 'global' });
    reportError(new Error('same'), { source: 'global' });
    reportError(new Error('other'), { source: 'global' });
    await flush();
    expect(rpc).toHaveBeenCalledTimes(2);

    vi.setSystemTime(new Date(Date.now() + DEDUPE_MS + 1));
    reportError(new Error('same'), { source: 'global' });
    await flush();
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it('tekilleştirme sayfa yenilense de sürer', async () => {
    const first = await loadTelemetry();
    first.reportError(new Error('reload loop'), { source: 'render', where: 'root' });
    await flush();

    const afterReload = await loadTelemetry();
    afterReload.reportError(new Error('reload loop'), { source: 'render', where: 'root' });
    await flush();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('bir sayfa yüklemesinde en çok 20 rapor gönderir', async () => {
    const { reportError } = await loadTelemetry();
    for (let i = 0; i < 30; i++) reportError(new Error(`error ${i}`), { source: 'global' });
    await flush();
    expect(rpc).toHaveBeenCalledTimes(20);
  });

  it('oturum yokken göndermez', async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const { reportError } = await loadTelemetry();
    reportError(new Error('signed out'), { source: 'global' });
    await flush();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('geliştirme derlemesinde yalnızca konsola yazar', async () => {
    devBuild = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { reportError } = await loadTelemetry();
    reportError(new Error('dev only'), { source: 'global' });
    await flush();
    expect(rpc).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('dev only'));
  });

  it('bozuk depolama kaydını yok sayar', async () => {
    window.localStorage.setItem('tekrar.telemetry.sent', '{bozuk');
    const { reportError } = await loadTelemetry();
    reportError(new Error('still sent'), { source: 'global' });
    await flush();
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
