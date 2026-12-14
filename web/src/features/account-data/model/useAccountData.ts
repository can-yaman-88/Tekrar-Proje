import { selectUserEmail, useSessionStore } from '@entities/session';
import { todayLocal } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { deleteAccount, exportTable, forgetLocalSession, listExportTables } from '../data/account-data.api';
import { buildExport, exportFileName, mapLimited } from './export';

/** Tables read at once while exporting: enough to be quick, few enough to be gentle. */
const EXPORT_CONCURRENCY = 4;

function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

const sameEmail = (a: string | null, b: string): boolean => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();

export function useAccountData() {
  const email = useSessionStore(selectUserEmail);
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [typedEmail, setTypedEmail] = useState('');

  const exportData = useMutation({
    mutationFn: async () => {
      const tables = await listExportTables();
      setProgress({ done: 0, total: tables.length });
      let done = 0;
      const rows = await mapLimited(tables, EXPORT_CONCURRENCY, async (table) => {
        const result = await exportTable(table);
        done++;
        setProgress({ done, total: tables.length });
        return [table, result] as const;
      });
      const file = buildExport(email ?? null, new Date(), rows);
      download(exportFileName(todayLocal()), JSON.stringify(file, null, 2));
      return Object.keys(file.tables).length;
    },
    onSuccess: (count) => showToast(`Verilerin indirildi (${count} bölüm).`, 'success'),
    onError: (error) => showToast(describeError(error).message, 'danger'),
    onSettled: () => setProgress(null),
  });

  const remove = useMutation({
    networkMode: 'always',
    mutationFn: () => deleteAccount(typedEmail),
    onSuccess: async () => {
      await forgetLocalSession();
      queryClient.clear();
      showToast('Hesabın ve bütün verilerin silindi.', 'success');
    },
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });

  return {
    email,
    onExport: () => exportData.mutate(),
    isExporting: exportData.isPending,
    progress,
    confirming,
    onStartDelete: () => {
      setTypedEmail('');
      setConfirming(true);
    },
    onCancelDelete: () => setConfirming(false),
    typedEmail,
    onChangeTypedEmail: setTypedEmail,
    canDelete: sameEmail(email ?? null, typedEmail) && !remove.isPending,
    onDelete: () => remove.mutate(),
    isDeleting: remove.isPending,
  };
}

export type AccountDataController = ReturnType<typeof useAccountData>;
