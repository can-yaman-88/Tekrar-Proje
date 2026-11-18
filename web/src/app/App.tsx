import { AppProviders, RootErrorBoundary } from '@core/index';
import { envError } from '@shared/config';
import { ErrorState } from '@shared/ui';
import { RouterProvider } from 'react-router';
import { router } from './router';

export function App() {
  if (envError) {
    return (
      <div className="grid min-h-dvh place-items-center bg-background">
        <ErrorState title="Uygulama yapılandırılmamış" message={envError} />
      </div>
    );
  }

  return (
    <RootErrorBoundary>
      <AppProviders>
        <RouterProvider router={router} />
      </AppProviders>
    </RootErrorBoundary>
  );
}
