import { GeneratePlanButton, PlanHistory, usePlanHistory } from '@features/weekly-plan';
import { ErrorState } from '@shared/ui';

/** Plans written into the week — Monday's own and the ones applied from the assistant — each undoable. */
export function PlansTab() {
  const vm = usePlanHistory();

  if (vm.error) {
    return <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />;
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-fg-muted">
          Haftayı artık asistanla planlıyorsun. Asistandan ve Pazartesi otomatik planından uygulanan planlar burada durur.
        </p>
        <GeneratePlanButton variant="secondary" label="Asistanla planla" />
      </div>
      <PlanHistory cards={vm.cards} isLoading={vm.isLoading} revertingId={vm.revertingId} onRevert={vm.onRevert} />
    </div>
  );
}
