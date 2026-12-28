import { DayDebriefsCard } from '@entities/session-coach';
import { CheckInApproval, CheckInForm, CheckInResult, useCheckinForm } from '@features/daily-check-in';
import { paths } from '@shared/config';
import { Card, Page } from '@shared/ui';
import { useNavigate } from 'react-router';

export function CheckInPage() {
  const form = useCheckinForm();
  const navigate = useNavigate();

  if (form.result) {
    return (
      <Page title="Plan güncellendi" description="Raporundan anladıklarım ve plana yaptıklarım." width="wide">
        <CheckInResult
          result={form.result}
          onDone={() => void navigate(paths.home)}
          onWriteAnother={form.reset}
          onOpenHistory={() => void navigate(paths.history)}
        />
      </Page>
    );
  }

  if (form.preview) {
    return (
      <Page title="Planı değiştirmeden önce" description="Yazdıklarından ve dosyandan bunları anladım. Onaylamadan planına hiçbir şey yazılmaz." width="wide">
        <CheckInApproval
          preview={form.preview}
          onApprove={form.approve}
          onDiscard={form.discard}
          isApproving={form.isApproving}
          isDiscarding={form.isDiscarding}
          error={form.approvalError}
        />
      </Page>
    );
  }

  return (
    <Page
      title="Bugün nasıl geçti?"
      description="Bir arkadaşına anlatır gibi yaz. Yapamadığın işler kendiliğinden yeniden planlanır."
      width="narrow"
    >
      <div className="space-y-4">
        {/* What they wrote when the clock stopped today: read before the evening report. */}
        {form.isCommand ? null : <DayDebriefsCard on={form.reportDate} />}
        <Card className="p-4">
          <CheckInForm form={form} />
        </Card>
      </div>
    </Page>
  );
}
