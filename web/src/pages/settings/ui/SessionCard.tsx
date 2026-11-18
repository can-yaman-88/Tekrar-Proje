import { useSignOut } from '@features/auth';
import { APP_VERSION } from '@shared/config';
import { Button, Card, CardHeader } from '@shared/ui';
import { LogOut, ShieldCheck } from 'lucide-react';

export function SessionCard() {
  const signOut = useSignOut();
  return (
    <Card>
      <CardHeader
        icon={ShieldCheck}
        title="Oturum"
        description={`Ortak bir bilgisayardaysan işin bitince çıkış yap. Tekrar web ${APP_VERSION}`}
        actions={
          <Button variant="secondary" icon={LogOut} loading={signOut.isPending} onClick={() => signOut.mutate()}>
            Çıkış yap
          </Button>
        }
        className="flex-wrap pb-5"
      />
    </Card>
  );
}
