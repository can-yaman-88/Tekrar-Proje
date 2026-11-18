import { ATTACHMENT_BUCKET, attachmentRepository, useFileLibrary } from '@entities/attachment';
import { filePath } from '@shared/config';
import { useQuery } from '@tanstack/react-query';
import { FileText, ImageOff } from 'lucide-react';
import { Link } from 'react-router';

/**
 * ![[file:<id>]] alone on a line: a picture of the library (a sketch, a photo
 * of the board) drawn in the note; any other file as a card that opens it.
 */
export function FileEmbed({ fileId, label }: { fileId: string; label: string }) {
  const library = useFileLibrary();
  const file = library.data?.find((one) => one.id === fileId);
  const image = file?.kind === 'file' && file.mimeType?.startsWith('image/') && file.storagePath ? file.storagePath : null;
  const url = useQuery({
    queryKey: ['file-embed-url', image],
    queryFn: () => attachmentRepository.signedUrl(ATTACHMENT_BUCKET, image ?? ''),
    enabled: image !== null,
    staleTime: 30 * 60_000,
  });
  if (image) {
    return (
      <figure className="note-embed">
        {url.data ? (
          <img src={url.data} alt={label} className="mx-auto max-h-[28rem] rounded-lg" loading="lazy" />
        ) : url.isError ? (
          <p className="flex items-center gap-1.5 text-[13px] text-fg-muted">
            <ImageOff className="size-4" aria-hidden /> Görsel yüklenemedi.
          </p>
        ) : (
          <div className="h-40 animate-pulse rounded-lg bg-skeleton" />
        )}
        <figcaption className="mt-1.5 text-center text-xs text-fg-muted">
          <Link to={filePath(fileId)} className="hover:text-primary">
            {label}
          </Link>
        </figcaption>
      </figure>
    );
  }
  return (
    <Link to={filePath(fileId)} className="note-embed flex items-center gap-2 text-sm text-fg hover:text-primary">
      <FileText className="size-4 text-danger" aria-hidden />
      {file?.title ?? label}
    </Link>
  );
}
