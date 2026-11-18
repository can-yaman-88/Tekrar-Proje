import { focusTimerKeys, focusTimerRepository, useFocusTimerDevices, type FocusTimerDevice } from '@entities/focus-timer';
import { formatShortDate, localDateOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { deviceThatUsed, displayCode, type OpenCode } from './pairing-code.model';

const timeOf = (iso: string): string => {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

const deviceName = (device: FocusTimerDevice): string => device.label ?? 'Adı bilinmeyen cihaz';

export interface DeviceRow {
  id: string;
  name: string;
  status: string;
}

/** A pairing code on screen: waiting to be typed in, used by a device, or out of time. */
export type CodeState =
  | { kind: 'waiting'; code: string; validUntil: string }
  | { kind: 'linked'; deviceName: string }
  | { kind: 'expired' };

/**
 * Settings → Focus Timer: the devices the timer is paired on, each with its
 * last report and its own remove. The browser cannot hand a link to the timer
 * the way the phone app does (an Android intent), so every device pairs with
 * a code typed into its timer.
 */
export function useFocusTimerLink() {
  const queryClient = useQueryClient();
  const [openCode, setOpenCode] = useState<OpenCode | null>(null);

  // Moves only when the open code runs out, so the card turns over on time.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!openCode) return;
    const left = Date.parse(openCode.code.expiresAt) - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), left + 250);
    return () => clearTimeout(timer);
  }, [openCode]);
  const expired = openCode !== null && now >= Date.parse(openCode.code.expiresAt);

  const devicesQuery = useFocusTimerDevices({
    pollWhile: (devices) => openCode !== null && !expired && !deviceThatUsed(devices, openCode),
  });
  const claimedBy = deviceThatUsed(devicesQuery.data, openCode);

  const refreshDevices = () => queryClient.invalidateQueries({ queryKey: focusTimerKeys.devices() });

  const issueCode = useMutation({
    mutationFn: async (): Promise<OpenCode> => {
      const [code, devices] = await Promise.all([
        focusTimerRepository.issueCode(),
        focusTimerRepository.devices(),
      ]);
      queryClient.setQueryData(focusTimerKeys.devices(), devices);
      return { code, known: new Set(devices.map((device) => device.id)) };
    },
    onSuccess: setOpenCode,
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  const remove = useMutation({
    mutationFn: (device: FocusTimerDevice) => focusTimerRepository.revoke(device.id),
    onSuccess: (_, device) => showToast(`${deviceName(device)} kaldırıldı. Kaydedilen süreler duruyor.`, 'success'),
    onError: (error) => showToast(describeError(error).message, 'danger'),
    onSettled: refreshDevices,
  });

  const devices = useMemo(() => devicesQuery.data ?? [], [devicesQuery.data]);
  const rows: DeviceRow[] = useMemo(
    () =>
      devices.map((device) => ({
        id: device.id,
        name: deviceName(device),
        status: device.lastUsedAt
          ? `Son eşitleme ${formatShortDate(localDateOf(device.lastUsedAt))} ${timeOf(device.lastUsedAt)}`
          : 'Henüz veri göndermedi',
      })),
    [devices],
  );

  const code: CodeState | null = !openCode
    ? null
    : claimedBy
      ? { kind: 'linked', deviceName: deviceName(claimedBy) }
      : expired
        ? { kind: 'expired' }
        : { kind: 'waiting', code: displayCode(openCode.code.code), validUntil: timeOf(openCode.code.expiresAt) };

  return {
    isLoading: devicesQuery.isPending,
    devices: rows,
    isFull: rows.length >= 5,
    code,
    isIssuingCode: issueCode.isPending,
    onIssueCode: () => issueCode.mutate(),
    onCloseCode: () => {
      setOpenCode(null);
      // A device that paired again retires its older pairing on its first report.
      void refreshDevices();
    },
    removingId: remove.isPending ? remove.variables?.id ?? null : null,
    onRemove: (id: string) => {
      const device = devices.find((candidate) => candidate.id === id);
      if (device) remove.mutate(device);
    },
  };
}

export type FocusTimerLinkController = ReturnType<typeof useFocusTimerLink>;
