import { useProfile } from '@entities/profile';
import { selectUserCreatedAt, selectUserEmail, useSessionStore } from '@entities/session';
import { paths } from '@shared/config';
import { APP_LOCALE } from '@shared/lib/date';
import { Card, CardHeader, CardRow, Skeleton } from '@shared/ui';
import { Link } from 'react-router';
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
        <CardRow label="Şifre">
          <Link to={paths.resetPassword} className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
            Şifreyi değiştir
          </Link>
        </CardRow>
        <CardRow label="İlk kurulum">
          <Link to={paths.welcome} className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
            Dört soruyu yeniden aç
          </Link>
        </CardRow>
      </dl>
    </Card>
  );
}
