import { Button, type ButtonProps } from '@shared/ui';
import { FileUp } from 'lucide-react';
import { useRef } from 'react';
import { uploadSummary, useSyllabusUpload } from '../model/useSyllabusUpload';

export interface SyllabusUploadButtonProps {
  /** Its topics go into this course, whatever name the document gives it. */
  courseId: string;
  courseName: string;
  variant?: ButtonProps['variant'];
}

/** "İzlence yükle" next to the course it is for: pick the PDF, wait, see what came out of it. */
export function SyllabusUploadButton({ courseId, courseName, variant = 'secondary' }: SyllabusUploadButtonProps) {
  const upload = useSyllabusUpload({ courseId });
  const fileInput = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        aria-label={`${courseName} izlencesini seç`}
        onChange={(event) => {
          upload.onFileChosen(event.target.files?.[0] ?? null);
          event.target.value = '';
        }}
      />
      <Button size="sm" variant={variant} icon={FileUp} loading={upload.isUploading} onClick={() => (upload.canRetry ? upload.retry() : fileInput.current?.click())}>
        {upload.isUploading ? 'İzlence okunuyor…' : upload.canRetry ? 'Yeniden dene' : 'İzlence yükle'}
      </Button>
      {upload.error ? (
        <p role="alert" className="basis-full text-xs text-danger">
          {upload.error.message}{' '}
          <button type="button" className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg" onClick={() => fileInput.current?.click()}>
            Başka dosya seç
          </button>
        </p>
      ) : upload.result ? (
        <p role="status" className="basis-full text-xs text-fg-muted">
          {uploadSummary(upload.result)}. {upload.result.warnings.join(' ')}
        </p>
      ) : null}
    </>
  );
}
