import { useCourses } from '@entities/course';
import { formatBytes } from '@entities/attachment';
import { useToday } from '@shared/lib/date';
import { Button, Callout, Dialog, IconButton } from '@shared/ui';
import { FileText, FileUp, Image as ImageIcon, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { usePastExamUpload } from '../model/usePastExamUpload';

export interface UploadPastExamDialogProps {
  open: boolean;
  onClose: () => void;
  /** The course on screen: the papers go there unless the student picks another. */
  defaultCourseId: string | null;
  /** Files dropped on the page before the dialog opened. */
  initialFiles?: readonly File[];
}

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';

/**
 * Old midterms and finals in: picked or dropped, named, put on their course,
 * and split into their questions right after.
 */
export function UploadPastExamDialog(props: UploadPastExamDialogProps) {
  // Mounted only while open: every opening starts with the course on screen and the files dropped.
  return props.open ? <UploadBody {...props} /> : null;
}

function UploadBody({ onClose, defaultCourseId, initialFiles }: UploadPastExamDialogProps) {
  const today = useToday();
  const courses = useCourses(today);
  const upload = usePastExamUpload(initialFiles);
  const [courseId, setCourseId] = useState<string | null>(defaultCourseId);
  const inputRef = useRef<HTMLInputElement>(null);
  const courseFieldId = useId();
  const { pick } = upload;
  const open = true;

  const close = () => {
    upload.clear();
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Çıkmış sınav yükle"
      description="Kağıtlar Dosyalar'a “Sınav” olarak kaydedilir ve sorularına ayrılır. Analiz yalnızca bilgi verir; planına dokunmaz."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={upload.uploading}>
            Vazgeç
          </Button>
          <Button
            icon={FileUp}
            loading={upload.uploading}
            disabled={upload.drafts.length === 0}
            onClick={() => void upload.upload(courseId).then((ok) => ok && onClose())}
            data-autofocus
          >
            {upload.drafts.length > 1 ? `${upload.drafts.length} sınavı yükle ve ayır` : 'Yükle ve sorulara ayır'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={courseFieldId} className="text-[13px] font-medium text-fg">
            Ders
          </label>
          <select
            id={courseFieldId}
            value={courseId ?? ''}
            onChange={(event) => setCourseId(event.target.value || null)}
            className="h-10 rounded-lg border border-border bg-surface px-3 text-[15px] text-fg shadow-soft focus-visible:border-primary focus-visible:outline-none"
          >
            <option value="">Derssiz (sorular konulara bağlanamaz)</option>
            {(courses.data ?? []).map((course) => (
              <option key={course.id} value={course.id}>
                {course.code ? `${course.code} · ${course.name}` : course.name}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            pick(Array.from(event.dataTransfer.files));
          }}
          className="flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-border px-4 py-6 text-sm text-fg-muted transition-colors hover:border-primary hover:text-primary"
        >
          <FileUp className="size-6" aria-hidden />
          <span className="font-medium">PDF ya da fotoğraf seç, veya buraya bırak</span>
          <span className="text-xs">Her biri en çok 20 MB · bir seferde 10 kağıt</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT}
          hidden
          onChange={(event) => {
            pick(Array.from(event.target.files ?? []));
            event.target.value = '';
          }}
        />

        {upload.drafts.length > 0 ? (
          <ul className="space-y-2">
            {upload.drafts.map((draft) => (
              <li key={draft.key} className="rounded-xl border border-border p-3">
                <div className="flex items-center gap-2">
                  {draft.mime === 'application/pdf' ? (
                    <FileText className="size-4 shrink-0 text-danger" aria-hidden />
                  ) : (
                    <ImageIcon className="size-4 shrink-0 text-primary" aria-hidden />
                  )}
                  <input
                    value={draft.title}
                    onChange={(event) => upload.rename(draft.key, event.target.value.slice(0, 200))}
                    aria-label="Sınavın adı"
                    className="h-9 min-w-0 flex-1 rounded-md border border-border bg-surface px-2.5 text-sm text-fg focus-visible:border-primary focus-visible:outline-none"
                  />
                  <span className="shrink-0 text-xs text-fg-subtle">{formatBytes(draft.file.size)}</span>
                  <IconButton icon={X} size="sm" label="Listeden çıkar" onClick={() => upload.remove(draft.key)} />
                </div>
                {draft.mime === 'application/pdf' ? (
                  <label className="mt-2 flex cursor-pointer items-start gap-2 text-xs text-fg-muted">
                    <input
                      type="checkbox"
                      checked={draft.printed}
                      onChange={(event) => upload.setPrinted(draft.key, event.target.checked)}
                      className="mt-0.5 size-4 accent-[var(--primary)]"
                    />
                    <span>
                      Basılı kağıt, el yazısı yok — metni doğrudan okunur, tarama ücreti ödenmez. Taranmış bir kağıtsa yine de taranır.
                    </span>
                  </label>
                ) : (
                  <p className="mt-2 text-xs text-fg-muted">Fotoğraf bir kez taranır; okunan metin saklanır.</p>
                )}
              </li>
            ))}
          </ul>
        ) : null}

        {courseId === null && upload.drafts.length > 0 ? (
          <Callout tone="warning">Ders seçmezsen sorular konulara bağlanamaz; analizde konu sıklığı çıkmaz.</Callout>
        ) : null}
      </div>
    </Dialog>
  );
}
