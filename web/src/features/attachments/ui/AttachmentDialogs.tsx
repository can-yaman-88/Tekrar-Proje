import { Button, Dialog, TextField } from '@shared/ui';
import { Download, ExternalLink } from 'lucide-react';
import type { AttachmentsController } from '../model/useAttachments';

export function LinkDialog({ controller: link }: { controller: AttachmentsController['link'] }) {
  return (
    <Dialog
      open={link.open}
      onClose={link.onDismiss}
      title="Link ekle"
      description="Konu anlatım videosu, bir makale, Drive’daki çözümler…"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={link.onDismiss}>
            Vazgeç
          </Button>
          <Button type="submit" form="attachment-link-form" disabled={!link.canSave}>
            Ekle
          </Button>
        </>
      }
    >
      <form
        id="attachment-link-form"
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          link.onSave();
        }}
      >
        <TextField
          label="Adres"
          data-autofocus
          inputMode="url"
          placeholder="https://www.youtube.com/watch?v=…"
          value={link.url}
          onChange={(event) => link.onUrl(event.target.value)}
          error={link.error}
        />
        <TextField
          label="Ad (isteğe bağlı)"
          placeholder={link.titlePlaceholder}
          value={link.title}
          onChange={(event) => link.onTitle(event.target.value)}
          hint={link.suggestion ? 'Boş bırakırsan videonun kendi adı kullanılır.' : undefined}
        />
      </form>
    </Dialog>
  );
}

export function RenameDialog({ controller: rename }: { controller: AttachmentsController['rename'] }) {
  return (
    <Dialog
      open={rename.open}
      onClose={rename.onDismiss}
      title={rename.isLink ? 'Linki düzenle' : 'Yeniden adlandır'}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={rename.onDismiss}>
            Vazgeç
          </Button>
          <Button type="submit" form="attachment-rename-form">
            Kaydet
          </Button>
        </>
      }
    >
      <form
        id="attachment-rename-form"
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          rename.onSave();
        }}
      >
        <TextField
          label="Ad"
          data-autofocus
          maxLength={200}
          value={rename.title}
          onChange={(event) => rename.onTitle(event.target.value)}
          error={rename.isLink ? null : rename.error}
        />
        {rename.isLink ? (
          <TextField
            label="Adres"
            inputMode="url"
            value={rename.url}
            onChange={(event) => rename.onUrl(event.target.value)}
            error={rename.error}
          />
        ) : null}
      </form>
    </Dialog>
  );
}

/** A quick look at a PDF or a picture without leaving the page. */
export function PreviewDialog({ controller: preview }: { controller: AttachmentsController['preview'] }) {
  return (
    <Dialog
      open={preview.open}
      onClose={preview.onDismiss}
      title={preview.title}
      size="xl"
      flush
      footer={
        preview.url ? (
          <>
            <Button variant="ghost" icon={Download} onClick={preview.onDownload}>
              İndir
            </Button>
            <a
              href={preview.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3.5 text-sm font-medium text-fg shadow-soft hover:bg-surface-hover"
            >
              <ExternalLink className="size-4" aria-hidden />
              Yeni sekmede aç
            </a>
          </>
        ) : null
      }
    >
      {preview.url === null ? null : preview.kind === 'pdf' ? (
        <iframe title={preview.title} src={preview.url} className="block h-[75dvh] w-full border-0 bg-surface-muted" />
      ) : (
        <div className="flex max-h-[75dvh] items-center justify-center overflow-auto bg-surface-muted p-4">
          <img src={preview.url} alt={preview.title} className="max-h-[70dvh] max-w-full rounded-lg object-contain" />
        </div>
      )}
    </Dialog>
  );
}
