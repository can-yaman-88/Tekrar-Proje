import { APP } from '@domain/app-name';
import { paths } from '@shared/config';
import { Button, Callout, Card, CardHeader, TextField } from '@shared/ui';
import { Download, ShieldUser, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import type { AccountDataController } from '../model/useAccountData';

export function AccountDataCard({ account }: { account: AccountDataController }) {
  const { progress } = account;
  return (
    <Card id="verilerim">
      <CardHeader
        icon={ShieldUser}
        title="Verilerin ve hesabın"
        description={`${APP.at} tutulan bütün kayıtlarını indirebilir ya da hesabını tamamen silebilirsin.`}
      />
      <div className="space-y-4 px-4 pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" icon={Download} loading={account.isExporting} onClick={account.onExport}>
            Verilerimi indir
          </Button>
          <p className="text-xs text-fg-muted">
            {progress
              ? `Hazırlanıyor: ${progress.done} / ${progress.total}`
              : 'Tek bir JSON dosyası iner. Yüklediğin dosyaları Dosyalar sayfasından ayrıca indirebilirsin.'}
          </p>
        </div>

        {account.confirming ? (
          <Callout tone="danger" title="Hesabın kalıcı olarak silinecek">
            <div className="space-y-3">
              <p>
                Derslerin, görevlerin, notların, kartların, sohbetlerin, yüklediğin dosyalar ve kayıtlı anahtarların silinir. Bu
                geri alınamaz. İstersen önce verilerini indir.
              </p>
              <TextField
                label="Onaylamak için e-posta adresini yaz"
                autoComplete="off"
                value={account.typedEmail}
                placeholder={account.email ?? ''}
                onChange={(event) => account.onChangeTypedEmail(event.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" icon={Trash2} loading={account.isDeleting} disabled={!account.canDelete} onClick={account.onDelete}>
                  Hesabımı kalıcı olarak sil
                </Button>
                <Button variant="ghost" disabled={account.isDeleting} onClick={account.onCancelDelete}>
                  Vazgeç
                </Button>
              </div>
            </div>
          </Callout>
        ) : (
          <Button variant="danger-soft" icon={Trash2} onClick={account.onStartDelete}>
            Hesabımı sil
          </Button>
        )}

        <p className="text-xs text-fg-muted">
          Verilerinin nasıl işlendiğini{' '}
          <Link to={paths.privacy} className="text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
            Aydınlatma Metni
          </Link>
          'nde okuyabilirsin.
        </p>
      </div>
    </Card>
  );
}
