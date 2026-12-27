import { seenLabel, useClaudeBoard } from '@entities/outside-ai';
import { useHiddenModules } from '@entities/profile';
import { paths } from '@shared/config';
import { Badge, Card, CardBody, CardHeader } from '@shared/ui';
import { ArrowRight, StickyNote } from 'lucide-react';
import { Link } from 'react-router';

/** Compact link in TodayPage's aside to the pinned Claude board on the Dış Asistan page. */
export function ClaudeBoardLinkCard() {
  const boardQuery = useClaudeBoard();
  const board = boardQuery.data;
  const hidden = useHiddenModules();

  if (!board || hidden.includes('outside_assistant')) return null;

  const previewLine =
    board.sections.length > 0
      ? board.sections.map((section) => section.title ?? section.id).join(' · ')
      : board.markdown.replace(/[#*_`>-]/g, '').replace(/\s+/g, ' ').trim();

  return (
    <Card aria-label="Claude panosu">
      <CardHeader
        icon={StickyNote}
        title="Claude panosu"
        description={`Son güncelleme ${seenLabel(board.updatedAt)}`}
        actions={<Badge tone="primary">sürüm {board.version}</Badge>}
      />
      <CardBody className="space-y-3">
        {previewLine ? <p className="line-clamp-2 text-xs text-fg-muted">{previewLine}</p> : null}
        <Link
          to={`${paths.outsideAssistant}?board=1`}
          className="inline-flex items-center gap-2 text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
        >
          Panoyu aç
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </CardBody>
    </Card>
  );
}
