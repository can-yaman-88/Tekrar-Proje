import {
  GCAL_STATE_PREFIX,
  type GoogleCalendarDisconnectResponse,
  type GoogleCalendarRunResponse,
  type GoogleCalendarStatus,
} from '@contracts/gcal.contract';
import { absoluteUrl, paths } from '@shared/config';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { googleCalendarRepository } from '../data/google-calendar.repository';

export const googleCalendarKeys = {
  all: ['google-calendar'] as const,
  status: () => [...googleCalendarKeys.all, 'status'] as const,
};

/** Registered OAuth redirect URI (shared with Gmail radar; googleReturnPath forwards state=gcal:* here). */
export const googleCalendarRedirectUri = (): string => absoluteUrl(paths.mas);

/** What is left of the permission at Google, said plainly: it may be shared with the Gmail radar. */
export function disconnectedText(googleAccess: GoogleCalendarDisconnectResponse['googleAccess']): string {
  switch (googleAccess) {
    case 'removed':
      return 'Google Takvim bağlantısı kesildi, Google’daki izin de kaldırıldı.';
    case 'kept_for_gmail':
      return 'Google Takvim bağlantısı kesildi. Google’daki izin duruyor, çünkü Gmail radarın da onu kullanıyor.';
    case 'unknown':
      return 'Google Takvim bağlantısı kesildi ama Google’daki izin kaldırılamadı. Google hesabının güvenlik ayarlarından kaldırabilirsin.';
    default:
      return 'Google Takvim bağlantısı kesildi.';
  }
}

export function useGoogleCalendar() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const handled = useRef(false);

  const statusQuery = useQuery<GoogleCalendarStatus>({
    queryKey: googleCalendarKeys.status(),
    queryFn: () => googleCalendarRepository.status(),
    staleTime: 30_000,
    retry: false,
  });

  const connect = useMutation({
    mutationFn: (redirectUri: string) => googleCalendarRepository.connectUrl(redirectUri),
  });

  const exchange = useMutation({
    mutationFn: (input: { code: string; state: string; redirectUri: string }) =>
      googleCalendarRepository.exchange(input.code, input.state, input.redirectUri),
    onSuccess: (res) => {
      queryClient.setQueryData(googleCalendarKeys.status(), res.status);
    },
  });

  const run = useMutation<GoogleCalendarRunResponse, Error>({
    mutationFn: () => googleCalendarRepository.run(),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: googleCalendarKeys.all }),
  });

  const setSyncSchedule = useMutation<GoogleCalendarStatus, Error, boolean>({
    mutationFn: (enabled) => googleCalendarRepository.setSyncSchedule(enabled),
    onSuccess: (next) => queryClient.setQueryData(googleCalendarKeys.status(), next),
  });

  const disconnect = useMutation({
    mutationFn: () => googleCalendarRepository.disconnect(),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: googleCalendarKeys.all }),
  });

  // Handle Google OAuth return forwarded from /mas when state starts with "gcal:".
  const { mutate: exchangeCode } = exchange;
  useEffect(() => {
    const state = params.get('state');
    const code = params.get('code');
    const denied = params.get('error');
    if (handled.current || !state?.startsWith(GCAL_STATE_PREFIX) || (!code && !denied)) return;
    handled.current = true;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const key of ['code', 'state', 'scope', 'error', 'authuser', 'prompt', 'hd']) next.delete(key);
        return next;
      },
      { replace: true },
    );
    if (denied || !code) {
      showToast('Google Takvim bağlanmadı: izin verilmedi.', 'danger');
      return;
    }
    exchangeCode(
      { code, state, redirectUri: googleCalendarRedirectUri() },
      {
        onSuccess: ({ status, sync }) =>
          showToast(
            sync.synced
              ? `Google Takvim ("${status.calendarName}") bağlandı ve eşitlendi (+${sync.created} etkinlik).`
              : 'Google Takvim bağlandı.',
            'success',
          ),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  }, [exchangeCode, params, setParams]);

  const onConnect = useCallback(() => {
    connect.mutate(googleCalendarRedirectUri(), {
      onSuccess: (url) => window.location.assign(url),
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });
  }, [connect]);

  const onRun = useCallback(() => {
    run.mutate(undefined, {
      onSuccess: (result) => {
        if (result.synced) {
          showToast(
            `Eşitlendi: +${result.created} yeni, ~${result.updated} güncel, −${result.deleted} silindi.`,
            'success',
          );
        } else {
          showToast(result.error ?? 'Eşitleme tamamlanamadı.', 'danger');
        }
      },
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });
  }, [run]);

  const onToggleSyncSchedule = useCallback(
    (enabled: boolean) => {
      setSyncSchedule.mutate(enabled, {
        onSuccess: () =>
          showToast(
            enabled
              ? 'Ders programı Google Takvim\'e eşitlenecek.'
              : 'Ders programı eşitlemesi kapatıldı (mevcut ders etkinlikleri sonraki eşitlemede kalkar).',
            'info',
          ),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      });
    },
    [setSyncSchedule],
  );

  const onDisconnect = useCallback(() => {
    disconnect.mutate(undefined, {
      onSuccess: ({ googleAccess }) => showToast(disconnectedText(googleAccess), 'info'),
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });
  }, [disconnect]);

  return {
    status: statusQuery.data ?? null,
    isLoading: statusQuery.isPending,
    loadError: statusQuery.isError ? describeError(statusQuery.error).message : null,
    isConnecting: connect.isPending || exchange.isPending,
    isSyncing: run.isPending,
    isUpdatingSetting: setSyncSchedule.isPending,
    isDisconnecting: disconnect.isPending,
    onConnect,
    onRun,
    onToggleSyncSchedule,
    onDisconnect,
  };
}
