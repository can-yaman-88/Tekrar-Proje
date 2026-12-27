import { useWaitingFindings } from '@entities/syllabus-upload';
import { Button, Callout } from '@shared/ui';
import { useState } from 'react';
import { countLabel } from '../domain/review-draft';
import { SyllabusReviewDialog } from './SyllabusReviewDialog';

export interface SyllabusFindingsCalloutProps {
  /** Only this course's; every course's when left out. */
  courseId?: string;
  /** The upload that was read just now: its list opens by itself, once. */
  openFor?: string | null;
  className?: string;
}

/** "İzlencede 5 teslim ve 2 sınav bulundu": stays until the student has gone over them. */
export function SyllabusFindingsCallout({ courseId, openFor = null, className }: SyllabusFindingsCalloutProps) {
  const waiting = useWaitingFindings();
  const [opened, setOpened] = useState<string | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  const list = (waiting.data ?? []).filter((item) => courseId === undefined || item.courseId === courseId);
  const openId = opened ?? (openFor !== null && openFor !== closed ? openFor : null);
  const open = list.find((item) => item.uploadId === openId);
  if (list.length === 0) return null;

  return (
    <div className={className}>
      <div className="space-y-3">
        {list.map((item) => (
          <Callout
            key={item.uploadId}
            tone="info"
            title={`${item.courseName} izlencesinde ${countLabel(item.findings.exams.length, item.findings.deadlines.length)} bulundu`}
            actions={
              <Button size="sm" variant="secondary" onClick={() => setOpened(item.uploadId)}>
                Gözden geçir
              </Button>
            }
          >
            <p>Sen onaylamadan derse eklenmez.</p>
          </Callout>
        ))}
      </div>
      {open ? (
        <SyllabusReviewDialog
          key={open.uploadId}
          waiting={open}
          onClose={() => {
            setOpened(null);
            setClosed(open.uploadId);
          }}
        />
      ) : null}
    </div>
  );
}
