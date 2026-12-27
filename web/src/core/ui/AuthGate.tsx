import { useSessionStore } from '@entities/session';
import { AiKeyHost } from '@features/llm-key';
import { paths } from '@shared/config';
import { FullPageLoader } from '@shared/ui';
import { Navigate, Outlet, useLocation, type Location } from 'react-router';

interface FromState {
  from: Pick<Location, 'pathname' | 'search' | 'hash'>;
}

const isFromState = (state: unknown): state is FromState => {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'object' && from !== null && typeof (from as { pathname?: unknown }).pathname === 'string';
};

/** Routes below need a signed-in student; anyone else is sent to sign in and brought back afterwards. */
export function RequireAuth() {
  const status = useSessionStore((s) => s.status);
  const location = useLocation();

  if (status === 'initializing') return <FullPageLoader label="Oturum açılıyor…" />;
  if (status === 'signedOut') {
    const state: FromState = { from: { pathname: location.pathname, search: location.search, hash: location.hash } };
    return <Navigate to={paths.signIn} replace state={state} />;
  }
  return (
    <>
      <Outlet />
      {/* The AI key, asked for only where something that needs it was pressed. */}
      <AiKeyHost />
    </>
  );
}

/** The sign-in page, for those not signed in; a session sends the student on to where they were going. */
export function GuestOnly() {
  const status = useSessionStore((s) => s.status);
  const location = useLocation();

  if (status === 'initializing') return <FullPageLoader label="Oturum açılıyor…" />;
  if (status === 'signedIn') {
    const target = isFromState(location.state) ? location.state.from : { pathname: paths.home };
    // Never back to the sign-in page itself.
    return <Navigate to={target.pathname === paths.signIn ? paths.home : target} replace />;
  }
  return <Outlet />;
}
