import { UploadPastExamDialog } from '@features/past-exam-upload';
import { cn } from '@shared/lib/cn';
import { Button, Card, EmptyState, ErrorState, Page, Skeleton } from '@shared/ui';
import { FileQuestion, FileUp, X } from 'lucide-react';
import { type DragEvent, useState } from 'react';
import { NO_COURSE, useExamAnalysisPage } from '../model/useExamAnalysisPage';
import { AnalysisPanel, SuggestionList } from './AnalysisPanel';
import { PaperCard } from './PaperCard';
import { SelectionTray } from './SelectionTray';

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/**
 * Sınav analizi: past midterms and finals, split into their questions and
 * tied to topics. What comes up, how often, with how many points; what the
 * student's mistakes and cards say about it; and a tray of picked questions
 * the assistant turns into a new exam. Nothing here touches the plan.
 */
export function ExamAnalysisPage() {
  const vm = useExamAnalysisPage();
  const [uploading, setUploading] = useState<{ files: File[] } | null>(null);
  const [dragging, setDragging] = useState(0);

  return (
    <Page
      title="Sınav analizi"
      description="Eski vize ve finallerin sorularına ayrılır ve konulara bağlanır. Sadece analiz: planına dokunmaz."
      width="wide"
      actions={
        <Button icon={FileUp} onClick={() => setUploading({ files: [] })}>
          Sınav yükle
        </Button>
      }
    >
      <div
        className="relative space-y-5"
        onDragEnter={(event) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          setDragging((depth) => depth + 1);
        }}
        onDragOver={(event) => {
          if (hasFiles(event)) event.preventDefault();
        }}
        onDragLeave={(event) => {
          if (hasFiles(event)) setDragging((depth) => Math.max(0, depth - 1));
        }}
        onDrop={(event) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          setDragging(0);
          setUploading({ files: Array.from(event.dataTransfer.files) });
        }}
      >
        {vm.error ? (
          <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
        ) : vm.loading ? (
          <div className="space-y-4">
            <Skeleton className="h-9 w-72" />
            <Skeleton className="h-64 w-full rounded-xl" />
            <Skeleton className="h-40 w-full rounded-xl" />
          </div>
        ) : vm.tabs.length === 0 ? (
          <Card>
            <EmptyState
              icon={FileQuestion}
              title="Henüz çıkmış sınav yok"
              message="Eski vize ve finallerini PDF ya da fotoğraf olarak yükle (buraya sürükleyip bırakabilirsin). Her kağıdı sorularına ayırır, konulara bağlarım: hangi konu ne sıklıkla çıkıyor görürsün, seçtiğin sorulara benzer yeni bir sınavı asistana hazırlatırsın. Dosyalar'a “Sınav” türüyle yüklediğin kağıtlar da burada görünür; asistanın hazırladığı deneme sınavları görünmez."
              action={{ label: 'Sınav yükle', onClick: () => setUploading({ files: [] }) }}
            />
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Dersler">
              {vm.tabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={vm.courseKey === tab.key}
                  onClick={() => vm.selectCourse(tab.key)}
                  className={cn(
                    'inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors',
                    vm.courseKey === tab.key
                      ? 'border-primary bg-primary-muted text-primary'
                      : 'border-border bg-surface text-fg-muted hover:border-border-strong hover:text-fg',
                  )}
                >
                  {tab.label}
                  <span className="rounded-full bg-surface-muted px-1.5 text-xs tabular-nums text-fg-muted">{tab.papers}</span>
                </button>
              ))}
            </div>

            {vm.courseKey === NO_COURSE ? (
              <p className="rounded-lg bg-surface-muted px-4 py-3 text-sm text-fg-muted">
                Bu kağıtlar bir derse bağlı değil: sorular konulara bağlanamaz. Dosyalar'da bir derse taşıyıp yeniden sorulara ayırabilirsin.
              </p>
            ) : null}

            <AnalysisPanel vm={vm} />
            <SuggestionList vm={vm} />

            <section aria-label="Sınav kağıtları" className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-fg">Sınavlar ve soruları</h2>
                <span className="text-sm text-fg-muted">— numaralara dokunup soru seç, farklı sınavlardan da seçebilirsin</span>
                {vm.onlyUnassigned ? (
                  <button
                    type="button"
                    onClick={() => vm.setOnlyUnassigned(false)}
                    className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-warning-muted px-2.5 py-1 text-xs font-medium text-warning"
                  >
                    Yalnızca konusu belli olmayanlar
                    <X className="size-3.5" aria-hidden />
                  </button>
                ) : null}
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                {vm.papers.map((paper) => (
                  <PaperCard key={paper.attachmentId} paper={paper} questions={vm.questionsOf(paper)} topics={vm.topics} vm={vm} />
                ))}
              </div>
            </section>
          </>
        )}

        <SelectionTray vm={vm} />

        {dragging > 0 ? (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary bg-primary-muted/70 text-sm font-medium text-primary">
            Sınav kağıtlarını buraya bırak
          </div>
        ) : null}
      </div>

      <UploadPastExamDialog
        open={uploading !== null}
        onClose={() => setUploading(null)}
        defaultCourseId={vm.courseId}
        initialFiles={uploading?.files}
      />
    </Page>
  );
}
