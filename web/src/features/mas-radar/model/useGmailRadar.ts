import type { GmailScanResponse } from '@contracts/mas.contract';
import { gmailThreadUrl } from '@domain/mas';
import {
  masTablesReady,
  type RadarAlert,
  useClearGmail,
  useConvertRadar,
  useDismissRadar,
  useGmailConnect,
  useGmailExchange,
  useGmailLink,
  useGmailStatus,
  useRadarAlerts,
  useScanGmail,
  useSetGmailClient,
} from '@entities/mas';
import { paths } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';

export type GmailStage = 'loading' | 'needs_db' | 'setup' | 'connect' | 'connected';

/** Where Google sends the student back: this very page, on this very origin. */
export const gmailRedirectUri = (): string => `${window.location.origin}${paths.mas}`;

export function scanMessage(result: GmailScanResponse): { text: string; tone: 'success' | 'info' | 'danger' } {
  const answered = result.answered > 0 ? ` ${result.answered} uyarı yanıtladığın için listeden çıktı.` : '';
  if (result.skipped === 'model_failed') {
    return { text: `${result.candidates} yeni mail okunamadı: model şu an yanıt vermedi.${answered}`, tone: 'danger' };
  }
  if (result.added > 0) return { text: `${result.added} yeni uyarı radarda.${answered}`, tone: 'success' };
  return { text: `Yeni bir şey yok: ${result.scanned} dizi tarandı, hepsi sessiz.${answered}`, tone: 'info' };
}

/**
 * The radar's whole state: is Gmail set up and connected, the alerts waiting,
 * and the three things an alert can become — a routine task, a Gmail tab, or
 * nothing ever again (with a moment to take that back).
 */
export function useGmailRadar() {
  const today = useToday();
  const link = useGmailLink();
  const status = useGmailStatus();
  const alerts = useRadarAlerts();
  const setClient = useSetGmailClient();
  const clear = useClearGmail();
  const connect = useGmailConnect();
  const exchange = useGmailExchange();
  const scan = useScanGmail();
  const convert = useConvertRadar();
  const dismiss = useDismissRadar();
  const [params, setParams] = useSearchParams();
  const handled = useRef(false);

  // Back from Google's consent screen: ?code=…&state=… (or ?error=access_denied).
  const { mutate: exchangeCode } = exchange;
  useEffect(() => {
    const code = params.get('code');
    const state = params.get('state');
    const denied = params.get('error');
    if (handled.current || (!code && !denied)) return;
    handled.current = true;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const key of ['code', 'state', 'scope', 'error', 'authuser', 'prompt', 'hd']) next.delete(key);
        return next;
      },
      { replace: true },
    );
    if (denied || !code || !state) {
      showToast('Gmail bağlanmadı: izin verilmedi.', 'danger');
      return;
    }
    exchangeCode(
      { code, state, redirectUri: gmailRedirectUri() },
      {
        onSuccess: (email) => showToast(email ? `Gmail bağlandı: ${email}. Salt-okunur.` : 'Gmail bağlandı (salt-okunur).', 'success'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  }, [exchangeCode, params, setParams]);

  const connected = status.data?.connected ?? link.data?.connectedAt != null;
  const hasClient = status.data ? status.data.clientSource !== 'none' : link.data?.clientHint != null;
  const stage: GmailStage =
    masTablesReady() === false
      ? 'needs_db'
      : link.isPending || (status.isPending && status.fetchStatus !== 'idle')
        ? 'loading'
        : connected
          ? 'connected'
          : hasClient
            ? 'connect'
            : 'setup';

  const startConnect = useCallback(() => {
    connect.mutate(gmailRedirectUri(), {
      onSuccess: (url) => window.location.assign(url),
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });
  }, [connect]);

  const runScan = useCallback(() => {
    scan.mutate(undefined, {
      onSuccess: (result) => {
        const message = scanMessage(result);
        showToast(message.text, message.tone);
      },
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });
  }, [scan]);

  const toTask = useCallback(
    (alert: RadarAlert) => {
      convert.mutate(
        { radarId: alert.id, taskId: crypto.randomUUID(), scheduledDate: today },
        {
          onSuccess: () => showToast('Rutin görev olarak bugüne eklendi; akademik kapasiteyi etkilemez.', 'success'),
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      );
    },
    [convert, today],
  );

  const ignore = useCallback(
    (alert: RadarAlert) => {
      dismiss.mutate(
        { radarId: alert.id },
        {
          onSuccess: () =>
            showToast('Yoksayıldı; bu dizi bir daha listelenmeyecek.', 'info', {
              label: 'Geri al',
              onClick: () => dismiss.mutate({ radarId: alert.id, undo: true }),
            }),
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      );
    },
    [dismiss],
  );

  const openInGmail = useCallback(
    (alert: RadarAlert) => window.open(gmailThreadUrl(alert.threadId, status.data?.email ?? link.data?.email ?? null), '_blank', 'noopener,noreferrer'),
    [link.data?.email, status.data?.email],
  );

  const saveClient = useCallback(
    (clientId: string, clientSecret: string, onSaved: () => void) =>
      setClient.mutate(
        { clientId, clientSecret },
        {
          onSuccess: () => {
            showToast('OAuth istemcisi kasaya kaydedildi. Şimdi Gmail\'i bağlayabilirsin.', 'success');
            onSaved();
          },
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      ),
    [setClient],
  );

  const disconnect = useCallback(
    (forgetClient: boolean) =>
      clear.mutate(forgetClient, {
        onSuccess: () => showToast(forgetClient ? 'Gmail bağlantısı ve istemci silindi.' : 'Gmail bağlantısı kesildi. Uyarılar duruyor.', 'info'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      }),
    [clear],
  );

  return {
    stage,
    email: status.data?.email ?? link.data?.email ?? null,
    clientSource: status.data?.clientSource ?? (link.data?.clientHint ? 'own' : 'none'),
    clientHint: link.data?.clientHint ?? null,
    lastScanAt: status.data?.lastScanAt ?? link.data?.lastScanAt ?? null,
    lastScanError: link.data?.lastScanError ?? null,
    alerts: alerts.data ?? [],
    alertsLoading: alerts.isPending,
    redirectUri: gmailRedirectUri(),
    isConnecting: connect.isPending || exchange.isPending,
    isScanning: scan.isPending,
    isSavingClient: setClient.isPending,
    startConnect,
    runScan,
    toTask,
    ignore,
    openInGmail,
    saveClient,
    disconnect,
  };
}

export type GmailRadarController = ReturnType<typeof useGmailRadar>;
