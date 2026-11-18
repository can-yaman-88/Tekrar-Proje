import { Button, Dialog } from '@shared/ui';
import { Download, ExternalLink } from 'lucide-react';
import { downloadBlob } from '../model/document';

/** "Önizle": the PDF as "Eklere kaydet" would keep it — looked at, downloaded, or nothing. */
export function PdfPreviewDialog({
  pdf,
  dirty,
  onClose,
}: {
  pdf: { url: string; blob: Blob; title: string } | null;
  /** The preview shows edits not saved yet. */
  dirty: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={pdf !== null}
      onClose={onClose}
      title={pdf ? `${pdf.title}.pdf` : ''}
      description={dirty ? 'Kaydedilmemiş değişikliklerinle birlikte; kaydedince belge de böyle olur.' : 'Eklere kaydedildiğinde tam olarak böyle görünür.'}
      size="xl"
      flush
      footer={
        pdf ? (
          <>
            <a
              href={pdf.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-medium text-fg-muted hover:bg-surface-hover hover:text-fg"
            >
              <ExternalLink className="size-4" aria-hidden />
              Yeni sekmede aç
            </a>
            <Button variant="secondary" icon={Download} onClick={() => downloadBlob(`${pdf.title}.pdf`, pdf.blob)}>
              PDF indir
            </Button>
            <Button onClick={onClose} data-autofocus>
              Kapat
            </Button>
          </>
        ) : null
      }
    >
      {pdf ? <iframe title={`${pdf.title} önizlemesi`} src={pdf.url} className="block h-[72dvh] w-full border-0 bg-surface-muted" /> : null}
    </Dialog>
  );
}
