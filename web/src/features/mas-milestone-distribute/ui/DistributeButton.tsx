import { Button } from '@shared/ui';
import { Zap } from 'lucide-react';
import type { DistributeRequest, MilestoneDistributor } from '../model/useMilestoneDistributor';

/** "⚡ Günlere görev olarak dağıt" on a milestone card. */
export function DistributeButton({
  distributor,
  request,
  disabled = false,
}: {
  distributor: MilestoneDistributor;
  request: DistributeRequest;
  disabled?: boolean;
}) {
  return (
    <Button
      size="sm"
      icon={Zap}
      disabled={disabled || (distributor.busy !== null && distributor.busy !== request.milestone.id)}
      loading={distributor.busy === request.milestone.id}
      onClick={() => void distributor.distribute(request)}
    >
      Günlere görev olarak dağıt
    </Button>
  );
}
