import { APP_NAME } from '@domain/app-name';
import { reportError } from '@shared/api/telemetry';
import { ErrorState } from '@shared/ui';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: unknown;
}

/**
 * The last line: an error above the router (in a provider) would otherwise
 * leave a blank window. Screens have their own boundary in the router; this
 * one only ever shows when the app itself could not start.
 */
export class RootErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    reportError(error, { source: 'render', where: 'root' });
    console.error(error, info.componentStack);
  }

  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="grid min-h-dvh place-items-center bg-background">
        <ErrorState
          title={`${APP_NAME} açılamadı`}
          message="Beklenmeyen bir hata oldu ve bize bildirildi. Sayfayı yenilemek çoğu zaman düzeltir."
          action={{ label: 'Sayfayı yenile', onClick: () => window.location.reload() }}
        />
      </div>
    );
  }
}
