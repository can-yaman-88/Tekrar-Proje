import { AttachmentRow } from '@entities/attachment';
import { cn } from '@shared/lib/cn';
import { Button, Skeleton } from '@shared/ui';
import { FileUp, Link2, Upload } from 'lucide-react';
import { useMemo, useRef, useState, type ClipboardEvent } from 'react';
import { ACCEPTED_FILES, useAttachments } from '../model/useAttachments';
import { RowMenu } from './AttachmentSection';
import { hasFiles } from './drag';
import { LinkDialog, PreviewDialog, RenameDialog } from './AttachmentDialogs';

export interface MistakeFilesProps {
  mistakeId: string;
  /** The entry's topic: its files are the topic's files too. */
  topicId: string;
}

/**
 * The files of one mistake-book entry, under the opened entry: the photo of
 * the problem it went wrong on, the page that explained it. Picked, dropped
 * or pasted (a screenshot with Ctrl+V); they also show among the topic's files.
 */
export function MistakeFiles({ mistakeId, topicId }: MistakeFilesProps) {
  const target = useMemo(() => ({ topicId, taskId: null, mistakeId }), [topicId, mistakeId]);
  const vm = useAttachments(target);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const items = vm.sections.flatMap((section) => section.items);

  const onPaste = (event: ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files);
    if (files.length === 0) return;
    event.preventDefault();
    vm.addFiles(files);
  };

  return (
    <section
      aria-label="Bu maddenin ekleri"
      tabIndex={-1}
      onPaste={onPaste}
      onDragEnter={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragDepth((depth) => depth + 1);
      }}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(event) => {
        if (!hasFiles(event)) return;
        setDragDepth((depth) => Math.max(0, depth - 1));
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragDepth(0);
        vm.addFiles(Array.from(event.dataTransfer.files));
      }}
      className={cn(
        'relative rounded-xl border border-border bg-surface-muted/40 outline-none',
        dragDepth > 0 && 'border-primary ring-2 ring-primary/30',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2.5">
        <h4 className="text-xs font-medium text-fg-muted">{items.length > 0 ? `Ekler · ${items.length}` : 'Ekler'}</h4>
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="ghost" icon={FileUp} onClick={() => inputRef.current?.click()}>
            Dosya ekle
          </Button>
          <Button size="sm" variant="ghost" icon={Link2} onClick={vm.openLink}>
            Link
          </Button>
        </div>
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPTED_FILES}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          vm.addFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />

      <div className="px-1.5 pt-1 pb-2">
        {vm.isLoading ? (
          <Skeleton className="mx-1.5 h-11" />
        ) : vm.error ? (
          <div className="flex items-center gap-3 px-1.5 py-1">
            <p className="flex-1 text-sm text-danger">{vm.error}</p>
            <Button size="sm" variant="ghost" onClick={vm.retry}>
              Tekrar dene
            </Button>
          </div>
        ) : items.length === 0 ? (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[13px] text-fg-muted hover:bg-surface-hover"
          >
            <Upload className="size-4 shrink-0 text-fg-subtle" aria-hidden />
            Sorunun fotoğrafını, çözümünü ya da notunu ekle — sürükle-bırak ya da Ctrl+V da olur.
          </button>
        ) : (
          <ul className="space-y-0.5">
            {items.map((attachment) => (
              <AttachmentRow
                key={attachment.id}
                attachment={attachment}
                previewUri={vm.previewOf(attachment)}
                busy={vm.busyId === attachment.id}
                onOpen={vm.onRowOpen}
                menu={<RowMenu attachment={attachment} vm={vm} topicId={topicId} />}
              />
            ))}
          </ul>
        )}
      </div>

      {dragDepth > 0 ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-primary-muted/80">
          <p className="flex items-center gap-2 text-sm font-semibold text-primary">
            <Upload className="size-4" aria-hidden />
            Bırak, bu maddeye eklensin
          </p>
        </div>
      ) : null}

      <LinkDialog controller={vm.link} />
      <RenameDialog controller={vm.rename} />
      <PreviewDialog controller={vm.preview} />
    </section>
  );
}
