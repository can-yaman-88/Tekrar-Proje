import { Button, Dialog, SegmentedControl, Skeleton } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { Download, ExternalLink, Eye, ScanText } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { formatBytes } from '../domain/attachment';
import { CATEGORY_LABEL } from '../domain/category';
import { describeFile, fileTypeOf, type LibraryFile, readingOf } from '../domain/library';
import { useKeptText } from '../model/attachment.queries';
import { CategoryBadge, ReadingBadge } from './FileBadges';

export interface FilePreviewDialogProps {
  file: LibraryFile | null;
  /** The stored file's short-lived address; null while it is being fetched. */
  url: string | null;
  onClose: () => void;
  onDownload: () => void;
  /** More buttons for the footer: "Asistana sor", "El yazısını tara"… */
  actions?: ReactNode;
}

type Tab = 'preview' | 'text';

/** What was read out of the file: its scan when there is one, else its text layer. */
function KeptText({ sha256 }: { sha256: string }) {
  const texts = useKeptText(sha256);
  if (texts.isPending) {
    return (
      <div className="space-y-2 p-5">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
      </div>
    );
  }
  const scan = texts.data?.find((row) => row.method === 'ocr');
  const layer = texts.data?.find((row) => row.method === 'text');
  const shown = scan ?? layer;
  if (!shown || shown.body.trim().length === 0) {
    return <p className="p-5 text-sm text-fg-muted">Bu dosyadan henüz okunmuş bir metin yok.</p>;
  }
  return (
    <div className="max-h-[70dvh] overflow-y-auto">
      <p className="sticky top-0 border-b border-border bg-surface-muted px-5 py-2 text-xs text-fg-muted">
        {scan
          ? `Taranmış metin${scan.model ? ` · ${scan.model}` : ''}${scan.pagesRead && scan.pages && scan.pagesRead < scan.pages ? ` · ilk ${scan.pagesRead} / ${scan.pages} sayfa tarandı` : scan.pages ? ` · ${scan.pages} sayfa` : ''}`
          : `PDF’in basılı metni${shown.pages ? ` · ${shown.pages} sayfa` : ''}`}
        {' — asistan bu dosyayı bu metinle okur.'}
      </p>
      <div className="px-5 py-4 text-sm">
        {scan ? <Markdown>{shown.body}</Markdown> : <pre className="font-sans text-sm whitespace-pre-wrap text-fg">{shown.body}</pre>}
      </div>
    </div>
  );
}

/**
 * A quick look at a file of the library without leaving the page: the PDF or
 * the picture, and — once it has been read — the text the assistant reads.
 */
export function FilePreviewDialog({ file, url, onClose, onDownload, actions }: FilePreviewDialogProps) {
  const [tab, setTab] = useState<Tab>('preview');
  const [shownId, setShownId] = useState<string | null>(null);
  if ((file?.id ?? null) !== shownId) {
    setShownId(file?.id ?? null);
    setTab('preview');
  }
  const type = file ? fileTypeOf(file) : null;
  const hasText = file !== null && file.contentSha256 !== null && (file.textStatus === 'text' || file.textStatus === 'ocr');
  const reading = file ? readingOf(file) : null;

  return (
    <Dialog
      open={file !== null}
      onClose={onClose}
      title={file?.title ?? ''}
      description={
        file ? (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span>{describeFile(file)}</span>
            {file.pageCount ? <span>· {file.pageCount} sayfa</span> : null}
            {file.courseName ? <span>· {file.courseName}{file.topicTitle ? ` › ${file.topicTitle}` : ''}</span> : null}
            <span className="sr-only">Türü: {CATEGORY_LABEL[file.category]}</span>
          </span>
        ) : undefined
      }
      size="xl"
      flush
      footer={
        file ? (
          <>
            <div className="mr-auto flex flex-wrap items-center gap-1.5">
              <CategoryBadge category={file.category} />
              <ReadingBadge file={file} />
              {file.sizeBytes ? <span className="text-xs text-fg-subtle">{formatBytes(file.sizeBytes)}</span> : null}
            </div>
            {actions}
            {type !== 'link' ? (
              <Button variant="ghost" icon={Download} onClick={onDownload}>
                İndir
              </Button>
            ) : null}
            {url ? (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3.5 text-sm font-medium text-fg shadow-soft hover:bg-surface-hover"
              >
                <ExternalLink className="size-4" aria-hidden />
                Yeni sekmede aç
              </a>
            ) : null}
          </>
        ) : null
      }
    >
      {file ? (
        <div>
          {hasText ? (
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-2">
              <SegmentedControl<Tab>
                label="Görünüm"
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'preview', label: 'Önizleme', icon: Eye },
                  { value: 'text', label: file.textStatus === 'ocr' ? 'Taranmış metin' : 'Okunan metin', icon: ScanText },
                ]}
              />
              {reading ? <span className="hidden text-xs text-fg-muted sm:block">{reading.hint}</span> : null}
            </div>
          ) : null}
          {tab === 'text' && file.contentSha256 ? (
            <KeptText sha256={file.contentSha256} />
          ) : url === null ? (
            <div className="p-5">
              <Skeleton className="h-[60dvh] w-full rounded-lg" />
            </div>
          ) : type === 'pdf' ? (
            <iframe title={file.title} src={url} className="block h-[72dvh] w-full border-0 bg-surface-muted" />
          ) : (
            <div className="flex max-h-[72dvh] items-center justify-center overflow-auto bg-surface-muted p-4">
              <img src={url} alt={file.title} className="max-h-[68dvh] max-w-full rounded-lg object-contain" />
            </div>
          )}
        </div>
      ) : null}
    </Dialog>
  );
}
