import { APP_NAME } from '@domain/app-name';
import { useSignOut } from '@features/auth';
import { APP_BUILT_AT, APP_COMMIT, APP_VERSION, SOURCE_CODE_URL } from '@shared/config';
import { buildLabel } from '../model/build-label';
import { Button, Card, CardHeader } from '@shared/ui';
import { LogOut, ShieldCheck } from 'lucide-react';

export function SessionCard() {
  const signOut = useSignOut();
  return (
    <Card>
      <CardHeader
        icon={ShieldCheck}
        title="Oturum"
        description="Ortak bir bilgisayardaysan işin bitince çıkış yap."
        actions={
          <Button variant="secondary" icon={LogOut} loading={signOut.isPending} onClick={() => signOut.mutate()}>
            Çıkış yap
          </Button>
        }
        className="flex-wrap pb-4"
      />
      <p className="px-4 pb-4 text-xs text-fg-muted">
        {APP_NAME} açık kaynaktır ve GNU AGPL-3.0 lisansıyla dağıtılır.{' '}
        <a href={SOURCE_CODE_URL} target="_blank" rel="noreferrer" className="text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
          Kaynak kodu
        </a>
      </p>
      <p className="px-4 pb-4 text-xs text-fg-muted">
        Yayındaki sürüm: <span className="font-medium text-fg">{buildLabel(APP_VERSION, APP_COMMIT, APP_BUILT_AT)}</span>
      </p>
    </Card>
  );
}
