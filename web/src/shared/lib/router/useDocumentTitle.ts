import { useEffect } from 'react';

const APP_NAME = 'Rondelet';

/** "Ayarlar · Tekrar" in the browser tab; the app's name alone when there is no title. */
export function useDocumentTitle(title: string | null): void {
  useEffect(() => {
    document.title = title ? `${title} · ${APP_NAME}` : APP_NAME;
  }, [title]);
}
