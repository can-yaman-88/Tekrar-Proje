import { AttachmentRow, type Attachment } from '@entities/attachment';
import { filesPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Button, Card, CardHeader, IconButton, Menu, MenuItem, MenuSeparator, Skeleton } from '@shared/ui';
import {
  Download,
  ExternalLink,
  Eye,
  FileText,
  FileUp,
  FolderOpen,
  Link2,
  MoreHorizontal,
  Paperclip,
  PencilLine,
  Share2,
  Star,
  StarOff,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { ACCEPTED_FILES, useAttachments, type AttachmentsController } from '../model/useAttachments';
import { LinkDialog, PreviewDialog, RenameDialog } from './AttachmentDialogs';
import { hasFiles } from './drag';

export interface AttachmentSectionProps {
  topicId: string;
  /** On a task's page; null on the topic's own. */
  taskId?: string | null;
  title?: string;
  /**
   * More of what goes with it, drawn above the files and counted with them —
   * on a task's page, the assistant conversations opened from the task.
   */
  extra?: { count: number; content: ReactNode } | null;
}


/** The "⋯" of one attachment: open, download, share, star, rename, delete. */
export function RowMenu({ attachment, vm, topicId }: { attachment: Attachment; vm: AttachmentsController; topicId: string }) {
  const isFile = attachment.kind === 'file';
  const navigate = useNavigate();
  return (
    <Menu
      label={`${attachment.title} için seçenekler`}
      trigger={(props) => (
        <IconButton
          {...props}
          icon={MoreHorizontal}
          size="sm"
          label={`${attachment.title} için seçenekler`}
          className="opacity-70 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
        />
      )}
    >
      {vm.hasPage(attachment) ? (
        <MenuItem icon={FileText} onSelect={() => vm.openPage(attachment)}>
          Dosya sayfası
        </MenuItem>
      ) : null}
      <MenuItem icon={isFile ? Eye : ExternalLink} onSelect={() => vm.onOpen(attachment)}>
        {isFile ? 'Önizle' : 'Linki aç'}
      </MenuItem>
      {isFile ? (
        <>
          <MenuItem icon={ExternalLink} onSelect={() => vm.onOpenInNewTab(attachment)}>
            Yeni sekmede aç
          </MenuItem>
          <MenuItem icon={Download} onSelect={() => vm.onDownload(attachment)}>
            İndir
          </MenuItem>
        </>
      ) : null}
      {vm.canShare(attachment) ? (
        <MenuItem icon={Share2} onSelect={() => vm.onShare(attachment)}>
          {isFile ? 'Paylaş' : 'Paylaş / kopyala'}
        </MenuItem>
      ) : null}
      {attachment.editable ? (
        <>
          <MenuSeparator />
          <MenuItem icon={attachment.starredAt ? StarOff : Star} onSelect={() => vm.onToggleStar(attachment)}>
            {attachment.starredAt ? 'Yıldızı kaldır' : 'Yıldızla'}
          </MenuItem>
          {attachment.kind === 'file' && attachment.mimeType === 'application/pdf' ? (
            <MenuItem icon={Type} onSelect={() => vm.onToggleHandwriting(attachment)}>
              {attachment.noHandwriting ? 'El yazısı var olarak işaretle' : 'El yazısı yok olarak işaretle'}
            </MenuItem>
          ) : null}
          <MenuItem icon={FolderOpen} onSelect={() => navigate(filesPath(`topic:${topicId}`))}>
            Dosyalarda göster
          </MenuItem>
          <MenuItem icon={PencilLine} onSelect={() => vm.onRename(attachment)}>
            {isFile ? 'Yeniden adlandır' : 'Adını ya da adresini düzenle'}
          </MenuItem>
          <MenuItem icon={Trash2} tone="danger" onSelect={() => vm.onDelete(attachment)}>
            Sil
          </MenuItem>
        </>
      ) : null}
    </Menu>
  );
}

/**
 * "Ekler": the PDFs, photos and links that go with a task — and, since they
 * are about what is being learned, with every other task of its topic. Files
 * can be picked or dropped anywhere on the card.
 */
export function AttachmentSection({ topicId, taskId = null, title = 'Ekler', extra = null }: AttachmentSectionProps) {
  const target = useMemo(() => ({ topicId, taskId }), [topicId, taskId]);
  const vm = useAttachments(target);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const isDragging = dragDepth > 0;
  const count = vm.count + (extra?.count ?? 0);

  return (
    <Card
      className={cn('relative transition-colors', isDragging && 'border-primary ring-2 ring-primary/30')}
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
    >
      <CardHeader
        icon={Paperclip}
        title={count > 0 ? `${title} · ${count}` : title}
        actions={
          <>
            <Button size="sm" variant="secondary" icon={FileUp} onClick={() => inputRef.current?.click()}>
              Dosya
            </Button>
            <Button size="sm" variant="secondary" icon={Link2} onClick={vm.openLink}>
              Link
            </Button>
          </>
        }
        className="flex-wrap items-center"
      />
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

      <div className="border-t border-border px-3 py-3">
        {extra && extra.count > 0 ? <div className="mb-3">{extra.content}</div> : null}
        {vm.isLoading ? (
          <div className="space-y-2 px-2">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : vm.error ? (
          <div className="flex items-center gap-3 px-2 py-1">
            <p className="flex-1 text-sm text-danger">{vm.error}</p>
            <Button size="sm" variant="ghost" onClick={vm.retry}>
              Tekrar dene
            </Button>
          </div>
        ) : vm.sections.length === 0 ? (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex w-full flex-col items-center gap-2 rounded-xl border border-dashed border-border-strong px-4 py-6 text-center hover:border-primary hover:bg-primary-muted/30"
          >
            <Upload className="size-5 text-fg-subtle" aria-hidden />
            <span className="max-w-md text-[13px] text-fg-muted">
              {vm.onTaskScreen
                ? 'Ders notunun PDF’i, tahtanın fotoğrafı ya da konu anlatım videosu: buraya eklediğin her şey bu konunun sonraki tekrarlarında da karşına çıkar.'
                : 'Bu konuya ya da görevlerine eklenen PDF, fotoğraf ve linkler burada toplanır.'}
            </span>
          </button>
        ) : (
          <div className="space-y-3">
            {vm.sections.map((section) => (
              <section key={section.key} aria-label={section.title ?? title}>
                {section.title ? (
                  <h3 className="px-2 pb-1 text-xs font-medium text-fg-muted">{section.title}</h3>
                ) : null}
                <ul className="space-y-0.5">
                  {section.items.map((attachment) => (
                    <AttachmentRow
                      key={attachment.id}
                      attachment={attachment}
                      previewUri={vm.previewOf(attachment)}
                      showTask={vm.showsTaskOf(attachment)}
                      busy={vm.busyId === attachment.id}
                      onOpen={vm.onRowOpen}
                      menu={<RowMenu attachment={attachment} vm={vm} topicId={topicId} />}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      <p className="border-t border-border px-5 py-2.5 text-xs text-fg-subtle">
        PDF, JPEG, PNG, WebP · dosya başı 20 MB · sürükleyip bırakabilirsin
      </p>

      {isDragging ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-primary-muted/80">
          <p className="flex items-center gap-2 text-sm font-semibold text-primary">
            <Upload className="size-4" aria-hidden />
            Bırak, eklensin
          </p>
        </div>
      ) : null}

      <LinkDialog controller={vm.link} />
      <RenameDialog controller={vm.rename} />
      <PreviewDialog controller={vm.preview} />
    </Card>
  );
}
