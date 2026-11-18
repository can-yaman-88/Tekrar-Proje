import { useProfile } from '@entities/profile';
import { selectUserCreatedAt, selectUserEmail, useSessionStore } from '@entities/session';
import { APP_LOCALE } from '@shared/lib/date';
import { Card, CardHeader, CardRow, Skeleton } from '@shared/ui';
import { UserRound } from 'lucide-react';

const formatJoined = (timestamp: string): string =>
  new Date(timestamp).toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });

export function AccountCard() {
  const email = useSessionStore(selectUserEmail);
  const createdAt = useSessionStore(selectUserCreatedAt);
  const profile = useProfile();

  return (
    <Card>
      <CardHeader icon={UserRound} title="Hesap" description="Telefondaki uygulamayla aynı hesap; veriler ikisinde de aynı." />
      <dl className="border-t border-border">
        <CardRow label="E-posta">{email}</CardRow>
        <CardRow label="Görünen ad">
          {profile.isPending ? (
            <Skeleton className="h-5 w-32" />
          ) : (
            (profile.data?.displayName ?? <span className="text-fg-muted">Belirtilmemiş</span>)
          )}
        </CardRow>
        {createdAt ? <CardRow label="Katılma tarihi">{formatJoined(createdAt)}</CardRow> : null}
      </dl>
    </Card>
  );
}
