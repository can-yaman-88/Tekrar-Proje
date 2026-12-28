import { useHiddenModules } from '@entities/profile';
import { MODULES_SECTION_ID } from '@features/module-switches';
import { googleReturnPath, hiddenModuleOf, paths } from '@shared/config';
import { EmptyState } from '@shared/ui';
import { EyeOff } from 'lucide-react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router';

/**
 * Modül kapatma: a page of a module the student hid (an old link, a bookmark)
 * says so and how to bring it back, instead of opening.
 */
export function ModuleGate() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const hidden = useHiddenModules();
  // Before the gate: Google returns to /mas whether or not that part is on, and a new account has it off.
  const back = googleReturnPath(pathname, search);
  if (back !== null) return <Navigate to={back} replace />;
  const current = hiddenModuleOf(pathname, hidden);
  if (current === null) return <Outlet />;
  return (
    <EmptyState
      icon={EyeOff}
      title={`${current.label} kapalı`}
      message="Bu bölüm hesabında kapalı duruyor. Ayarlar’dan açabilirsin; varsa eski verilerin olduğu gibi gelir."
      action={{ label: 'Ayarlar’dan aç', onClick: () => navigate(`${paths.settings}#${MODULES_SECTION_ID}`) }}
      secondaryAction={{ label: 'Bugün', onClick: () => navigate(paths.home) }}
      className="min-h-[60vh]"
    />
  );
}
