import { ExamChip, ExamChipSkeleton, type ExamChipModel } from '@entities/exam';
import { examPath } from '@shared/config';
import { Card, CardHeader } from '@shared/ui';
import { GraduationCap } from 'lucide-react';

export interface ExamCountdownProps {
  exams: readonly ExamChipModel[];
  loading: boolean;
}

/** Hidden entirely when nothing is coming up — no empty chrome. */
export function ExamCountdown({ exams, loading }: ExamCountdownProps) {
  if (!loading && exams.length === 0) return null;
  return (
    <Card>
      <CardHeader icon={GraduationCap} title="Yaklaşan sınavlar" />
      <ul className="space-y-2 px-4 pb-4">
        {loading
          ? [0, 1, 2].map((i) => (
              <li key={i}>
                <ExamChipSkeleton />
              </li>
            ))
          : exams.map((exam) => (
              <li key={exam.id}>
                <ExamChip model={exam} to={examPath(exam.id)} />
              </li>
            ))}
      </ul>
    </Card>
  );
}

