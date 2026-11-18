import { NotFoundPage } from '@pages/not-found';
import { reportError } from '@shared/api/telemetry';
import { isDevBuild, paths } from '@shared/config';
import { ErrorState } from '@shared/ui';
import { useEffect } from 'react';
import { isRouteErrorResponse, useLocation, useNavigate, useRouteError } from 'react-router';

/**
 * Shown in place of a screen that threw while rendering or loading. Inside the
 * shell it replaces only the page, so the sidebar stays usable; at the root it
 * is the whole window. The error is filed so it gets fixed.
 */
export function RouteErrorBoundary() {
  const error = useRouteError();
  const location = useLocation();
  const navigate = useNavigate();
  const notFound = isRouteErrorResponse(error) && error.status === 404;

  useEffect(() => {
    if (!notFound) reportError(error, { source: 'render', where: location.pathname });
  }, [error, notFound, location.pathname]);

  if (notFound) return <NotFoundPage />;

  const detail = error instanceof Error ? error.message : isRouteErrorResponse(error) ? error.statusText : null;
  return (
    <ErrorState
      className="min-h-[60vh]"
      title="Bu ekran açılamadı"
      message={
        isDevBuild() && detail
          ? detail
          : 'Beklenmeyen bir hata oldu ve bize bildirildi. Sayfayı yenilemek çoğu zaman düzeltir.'
      }
      action={{ label: 'Sayfayı yenile', onClick: () => window.location.reload() }}
      secondaryAction={{ label: 'Ana sayfaya dön', onClick: () => void navigate(paths.home) }}
    />
  );
}
