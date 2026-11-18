import { formatBytes } from '@entities/attachment';
import { cn } from '@shared/lib/cn';
import { Button, IconButton } from '@shared/ui';
import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { CHECKIN_ACCEPT, type CheckinFilesController } from '../model/useCheckinFiles';

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');

/**
 * The report's files: an assignment sheet, a photo of the board, solutions.
 * Each gets its handle (F1, F2…) in the order it will be read; the report can
 * point at one ("F2 Ödev 4'ün kâğıdı").
 */
export function CheckinFilePicker({ files, disabled }: { files: CheckinFilesController; disabled: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isOver, setOver] = useState(false);

  return (
    <div
      className={cn(
        'rounded-xl border border-dashed px-3 py-2.5 transition-colors',
        isOver ? 'border-primary bg-primary-muted/40' : 'border-border-strong',
      )}
      onDragOver={(event) => {
        if (!hasFiles(event) || disabled) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (!hasFiles(event) || disabled) return;
        event.preventDefault();
        setOver(false);
        files.add(Array.from(event.dataTransfer.files));
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          icon={Paperclip}
          disabled={disabled || files.files.length >= files.max}
          onClick={() => inputRef.current?.click()}
        >
          Dosya ekle
        </Button>
        <span className="text-xs text-fg-subtle">
          PDF ya da fotoğraf · en fazla {files.max} dosya, her biri 10 MB · sürükleyip bırakabilirsin
        </span>
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={CHECKIN_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          files.add(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
      {files.files.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-2">
          {files.files.map((entry, index) => {
            const Icon = entry.mimeType === 'application/pdf' ? FileText : ImageIcon;
            return (
              <li
                key={entry.key}
                className="flex max-w-full items-center gap-2 rounded-lg border border-border bg-surface py-1 pr-1 pl-2 text-[13px]"
              >
                <span className="rounded bg-primary-muted px-1.5 font-mono text-xs font-semibold text-primary">
                  F{index + 1}
                </span>
                <Icon className="size-3.5 shrink-0 text-fg-muted" aria-hidden />
                <span className="max-w-56 truncate text-fg" title={entry.file.name}>
                  {entry.file.name}
                </span>
                <span className="text-xs text-fg-subtle">{formatBytes(entry.file.size)}</span>
                <IconButton
                  icon={X}
                  size="sm"
                  label={`${entry.file.name} dosyasını çıkar`}
                  disabled={disabled}
                  onClick={() => files.remove(entry.key)}
                  className="size-6"
                />
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
