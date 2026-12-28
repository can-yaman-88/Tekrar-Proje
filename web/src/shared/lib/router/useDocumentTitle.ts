import { APP_NAME } from '@domain/app-name';
import { useEffect } from 'react';

/** "Ayarlar · Rondelet" in the browser tab; the app's name alone when there is no title. */
export function useDocumentTitle(title: string | null): void {
  useEffect(() => {
    document.title = title ? `${title} · ${APP_NAME}` : APP_NAME;
  }, [title]);
}
