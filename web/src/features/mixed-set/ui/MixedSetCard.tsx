import type { Task } from '@entities/task';
import { Button, Card, CardBody, CardHeader } from '@shared/ui';
import { Shuffle } from 'lucide-react';
import type { MixedSetController } from '../model/useMixedSet';

/** On the set's own page: what it is, and the way to finish (or re-score) it. */
export function MixedSetCard({ task, controller }: { task: Task; controller: MixedSetController }) {
  const done = task.status === 'completed';
  return (
    <Card>
      <CardHeader
        icon={Shuffle}
        title="Karışık tekrar seti"
        description={
          done
            ? 'Set bitti; her konunun puanı kendi tekrar takvimine yazıldı. Yanlış girdiysen düzeltebilirsin.'
            : 'Soruları yönergedeki sırayla çöz (A B C A B A…). Bitince her konu için kaç doğru yaptığını işaretle: %60’ın altında kalan konu yarın yeniden gelir.'
        }
      />
      <CardBody>
        <Button variant={done ? 'secondary' : 'primary'} onClick={() => controller.openFor(task)}>
          {done ? 'Puanları düzelt' : 'Seti bitirdim'}
        </Button>
      </CardBody>
    </Card>
  );
}
