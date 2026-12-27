import { useLmsLink } from '@entities/lms';
import { useHiddenModules } from '@entities/profile';
import { paths } from '@shared/config';
import { isBoolean, localStore } from '@shared/lib/storage';
import { Button, buttonStyles, Callout } from '@shared/ui';
import { useState } from 'react';
import { Link } from 'react-router';

const DISMISSED_KEY = 'tekrar.okul-takvimi-onerisi-kapali';

/**
 * "Okul takvimini bağla": the shortest way to every deadline, said where the
 * courses are. Gone once the calendar is connected, or once it was closed.
 */
export function SchoolCalendarCallout({ className }: { className?: string }) {
  const link = useLmsLink();
  const hidden = useHiddenModules();
  const [dismissed, setDismissed] = useState(() => localStore.get(DISMISSED_KEY, false, isBoolean));
  if (dismissed || hidden.includes('radar') || !link.isSuccess || link.data?.connectedAt) return null;

  return (
    <Callout
      className={className}
      title="Teslim tarihlerin okul takviminden gelsin"
      actions={
        <>
          <Link to={paths.radar} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
            Takvimi bağla
          </Link>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setDismissed(true);
              localStore.set(DISMISSED_KEY, true);
            }}
          >
            Gösterme
          </Button>
        </>
      }
    >
      <p>Moodle takviminin bağlantısını bir kez yapıştır. Ödevler ve sınavlar öneri olarak düşer, onayladığın planına girer. Şifre ya da yapay zekâ anahtarı istemez.</p>
    </Callout>
  );
}
