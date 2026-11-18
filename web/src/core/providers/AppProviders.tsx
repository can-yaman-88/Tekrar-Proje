import { queryClient } from '@shared/api/query';
import { ConfirmHost, ToastHost, useApplyTheme } from '@shared/ui';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { installChunkReload } from '../bootstrap/chunkReload';
import { installErrorReporting } from '../bootstrap/errorReporting';
import { useAttachmentTrash } from '../bootstrap/useAttachmentTrash';
import { useAuthListener } from '../bootstrap/useAuthListener';
import { useTimezoneSync } from '../bootstrap/useTimezoneSync';
import { QueryDevtools } from './QueryDevtools';

installErrorReporting();
installChunkReload();

/** App-wide effects that need the query client but draw nothing. */
function Bridges() {
  useApplyTheme();
  useAuthListener();
  useTimezoneSync();
  useAttachmentTrash();
  return null;
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <Bridges />
      {children}
      <ToastHost />
      <ConfirmHost />
      <QueryDevtools />
    </QueryClientProvider>
  );
}
