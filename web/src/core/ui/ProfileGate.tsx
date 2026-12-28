import { useProfile } from '@entities/profile';
import { FullPageLoader } from '@shared/ui';
import { Outlet } from 'react-router';

/**
 * Screens below follow the student's own settings: which parts are open, how a
 * topic is studied. They open once those are read, so nobody sees another
 * student's words or a closed part for a moment, and nothing is fetched twice.
 * A read that failed opens them too (the retries are over by then): what would
 * write a plan or a setting from an unread profile waits for it on its own.
 */
export function ProfileGate() {
  // isFetched, not isPending: a retry later on must not take the page away.
  const { isFetched } = useProfile();
  return isFetched ? <Outlet /> : <FullPageLoader label="Yükleniyor…" />;
}
