import {
  CategoryBadge,
  describeFile,
  FILE_NOTE_MAX,
  FilePreviewDialog,
  FileGlyph,
  fileTypeOf,
  formatBytes,
  type LibraryFile,
  ORIGIN_LABEL,
  readingOf,
  ReadingBadge,
} from '@entities/attachment';
import { rememberedExamEnabled, useAutomationSettings } from '@entities/automation';
import { isAnalyzing, paperName } from '@entities/past-exam';
import { AskMenuButton } from '@features/file-library';
import { automationPath, coursePath, documentPath, examAnalysisPath, filesPath, paths, projectPagePath, projectPath, quizPath, taskPath, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatLongDate, localDateOf } from '@shared/lib/date';
import { Badge, Button, buttonStyles, Card, CardHeader, ErrorState, Skeleton, TextArea } from '@shared/ui';
import {
  ArrowLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileQuestion,
  Info,
  Link2,
  NotebookPen,
  ScanText,
  Sparkles,
  Star,
  StarOff,
  WandSparkles,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { type FileDetailPageModel, useFileDetailPage } from '../model/useFileDetailPage';
import { FileEditCard } from './FileEditCard';

function BackLink() {
  const navigate = useNavigate();
  const location = useLocation();
  const canGoBack = location.key !== 'default';
  return (
    <button
      type="button"
      onClick={() => void (canGoBack ? navigate(-1) : navigate(paths.files))}
      className="mb-4 inline-flex items-center gap-2 text-sm font-medium text-fg-muted hover:text-fg"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {canGoBack ? 'Geri' : 'Dosyalar'}
    </button>
  );
}

function LoadingState() {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 px-4 py-6 sm:px-6 lg:px-10 lg:py-8" aria-busy>
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-8 w-2/3" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-4">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      </div>
    </div>
  );
}

/** Dosyalar › Fizik II › Gauss yasası — each a folder of the library. */
function Crumbs({ file }: { file: LibraryFile }) {
  const crumbs = [
    { label: 'Dosyalar', to: paths.files },
    ...(file.projectId
      ? [{ label: file.projectTitle ?? 'Proje', to: filesPath(`project:${file.projectId}`) }]
      : file.courseId
        ? [{ label: file.courseName ?? 'Ders', to: filesPath(`course:${file.courseId}`) }]
        : [{ label: 'Genel', to: filesPath('general') }]),
    ...(file.projectPageId ? [{ label: file.projectPageTitle ?? 'Sayfa', to: filesPath(`ppage:${file.projectPageId}`) }] : []),
    ...(file.topicId ? [{ label: file.topicTitle ?? 'Konu', to: filesPath(`topic:${file.topicId}`) }] : []),
  ];
  return (
    <nav aria-label="Dosyanın yeri" className="flex flex-wrap items-center gap-1 text-sm text-fg-muted">
      {crumbs.map((crumb, index) => (
        <span key={crumb.to} className="inline-flex items-center gap-1">
          {index > 0 ? <ChevronRight className="size-3.5 text-fg-muted" aria-hidden /> : null}
          <Link to={crumb.to} className="hover:text-primary hover:underline">
            {crumb.label}
          </Link>
        </span>
      ))}
    </nav>
  );
}

/** The file's face: its picture or its kind, and the way in — "Önizle". */
function Cover({ vm, file }: { vm: FileDetailPageModel; file: LibraryFile }) {
  const type = fileTypeOf(file);
  const open = () => vm.actions.open(file);
  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={open}
        className="group flex w-full flex-col items-center justify-center gap-3 bg-surface-muted/60 px-4 py-8 text-center transition-colors hover:bg-surface-muted"
      >
        {type === 'image' && vm.thumbnail ? (
          <img src={vm.thumbnail} alt={file.title} className="max-h-72 max-w-full rounded-lg border border-border object-contain shadow-soft" />
        ) : (
          <span className="inline-flex size-20 items-center justify-center rounded-2xl border border-border bg-surface shadow-soft">
            <FileGlyph file={file} size="lg" className="bg-transparent" />
          </span>
        )}
        <span className="text-sm text-fg-muted">
          {describeFile(file)}
          {file.pageCount ? ` · ${file.pageCount} sayfa` : ''}
        </span>
        <span className={cn(buttonStyles({ size: 'lg' }), 'pointer-events-none')}>
          {type === 'link' ? <ExternalLink className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          {type === 'link' ? 'Bağlantıyı aç' : 'Önizle'}
        </span>
      </button>
    </Card>
  );
}

/** "Notlar": what the file is for, where the student got stuck in it. */
function NoteCard({ vm, fileId }: { vm: FileDetailPageModel; fileId: string }) {
  const [text, setText] = useState<string | null>(null);
  const [shownFor, setShownFor] = useState(fileId);
  if (shownFor !== fileId) {
    setShownFor(fileId);
    setText(null);
  }
  const value = text ?? vm.note.value;
  const dirty = text !== null && text.trim() !== vm.note.value.trim();
  return (
    <Card>
      <CardHeader icon={NotebookPen} title="Notlar" description="Bu dosya ne için, neresinde takıldın — bir dahaki açışında karşına çıkar." />
      <div className="space-y-3 border-t border-border px-4 py-4">
        {vm.note.loading ? (
          <Skeleton className="h-24 w-full" />
        ) : !vm.note.ready ? (
          <p className="text-sm text-fg-muted">Notlar için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.</p>
        ) : (
          <>
            <TextArea
              label="Not"
              hideLabel
              rows={4}
              maxLength={FILE_NOTE_MAX}
              placeholder="Örneğin: 3. sorunun çözümü burada; 12. sayfadaki ispatı anlamadım."
              value={value}
              onChange={(event) => setText(event.target.value)}
            />
            <div className="flex items-center justify-end gap-2">
              {dirty ? (
                <Button variant="ghost" onClick={() => setText(null)}>
                  Vazgeç
                </Button>
              ) : null}
              <Button
                disabled={!dirty}
                loading={vm.note.saving}
                onClick={() => {
                  vm.note.save(value);
                  setText(null);
                }}
              >
                Notu kaydet
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 text-sm">
      <dt className="shrink-0 text-fg-muted">{label}</dt>
      <dd className="min-w-0 text-right text-fg">{children}</dd>
    </div>
  );
}

/** Where the file is used: its course, topic and task, its analysis, the document it came from. */
function LinksCard({ vm, file }: { vm: FileDetailPageModel; file: LibraryFile }) {
  const { paper } = vm.exam;
  const analysis = paper?.analysis ?? null;
  const showsExam = file.kind === 'file' && (file.category === 'exam' || analysis !== null);
  const links = [
    file.projectId ? { to: projectPath(file.projectId), label: file.projectTitle ?? 'Proje', hint: 'Proje' } : null,
    file.projectId && file.projectPageId
      ? { to: projectPagePath(file.projectId, file.projectPageId), label: file.projectPageTitle ?? 'Sayfa', hint: 'Sayfa' }
      : null,
    file.courseId ? { to: coursePath(file.courseId), label: file.courseName ?? 'Ders', hint: 'Ders' } : null,
    file.topicId ? { to: topicPath(file.topicId), label: file.topicTitle ?? 'Konu', hint: 'Konu' } : null,
    file.taskId ? { to: taskPath(file.taskId), label: file.taskTitle ?? 'Görev', hint: 'Görev' } : null,
    vm.source
      ? vm.source.kind === 'quiz'
        ? { to: quizPath(vm.source.messageId), label: 'Asistanın sınavı — çöz', hint: 'Kaynağı' }
        : { to: documentPath(vm.source.messageId), label: 'Asistanın belgesi', hint: 'Kaynağı' }
      : null,
  ].filter((link) => link !== null);
  if (links.length === 0 && !showsExam) return null;
  return (
    <Card>
      <CardHeader icon={Link2} title="Bağlı olduğu yerler" />
      <div className="space-y-3 border-t border-border px-4 py-4">
        {links.length > 0 ? (
          <ul className="space-y-1">
            {links.map((link) => (
              <li key={link.to}>
                <Link to={link.to} className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm hover:bg-surface-hover">
                  <span className="w-14 shrink-0 text-xs text-fg-muted">{link.hint}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-fg">{link.label}</span>
                  <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {showsExam ? (
          <div className="rounded-lg border border-border bg-surface-muted/50 p-3">
            <p className="flex items-center gap-2 text-xs font-medium text-fg">
              <FileQuestion className="size-4 text-fg-muted" aria-hidden />
              Sınav analizi
            </p>
            <p className="mt-1 text-xs text-fg-muted">
              {paper && analysis
                ? isAnalyzing(paper)
                  ? 'Sorularına ayrılıyor…'
                  : analysis.status === 'done'
                    ? `${paperName(paper)} · ${analysis.questionCount} soru`
                    : 'Sorularına ayrılamadı; yeniden deneyebilirsin.'
                : file.origin === 'assistant_doc' || file.origin === 'automation'
                  ? `${file.origin === 'automation' ? 'Not otomasyonunun' : 'Asistanın'} hazırladığı sınavlar Sınav analizinde görünmez. İstersen gönderebilirsin.`
                  : 'Sınav analizinde görünüyor; henüz sorularına ayrılmadı.'}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {analysis || (file.origin !== 'assistant_doc' && file.origin !== 'automation') ? (
                <Link to={examAnalysisPath({ course: file.courseId ?? 'none' })} className={buttonStyles({ size: 'sm', variant: 'secondary' })}>
                  Sınav analizinde aç
                </Link>
              ) : null}
              {!analysis || analysis.status === 'failed' ? (
                <Button size="sm" variant={analysis ? 'secondary' : 'primary'} icon={ScanText} loading={vm.exam.running || (paper !== null && isAnalyzing(paper))} onClick={vm.exam.analyze}>
                  {(file.origin === 'assistant_doc' || file.origin === 'automation') && !analysis ? 'Sınav analizine gönder' : 'Sorulara ayır'}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

export function FileDetailPage() {
  const { fileId = '' } = useParams<{ fileId: string }>();
  const vm = useFileDetailPage(fileId);
  const navigate = useNavigate();
  const { actions } = vm;
  // Not otomasyonu's exam maker may be switched off: then only "Temize çek" is offered.
  const automation = useAutomationSettings();
  const [rememberedExams] = useState(rememberedExamEnabled);
  const examsOn = automation.data?.examEnabled ?? rememberedExams;

  if (vm.error) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 lg:px-10">
        <BackLink />
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      </div>
    );
  }
  if (vm.isLoading) return <LoadingState />;
  const { file } = vm;
  if (!file) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 lg:px-10">
        <BackLink />
        <ErrorState title="Dosya bulunamadı" message="Silinmiş ya da başka bir hesaba ait olabilir." action={{ label: 'Dosyalara dön', onClick: () => void navigate(paths.files) }} />
      </div>
    );
  }

  const type = fileTypeOf(file);
  const reading = readingOf(file);
  const preview = actions.preview;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
      <BackLink />
      <header className="mb-6 space-y-2">
        <Crumbs file={file} />
        <h1 className="text-2xl font-semibold tracking-tight break-words text-fg">{file.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <CategoryBadge category={file.category} />
          <Badge>{describeFile(file)}</Badge>
          {file.pageCount ? <Badge>{file.pageCount} sayfa</Badge> : null}
          <ReadingBadge file={file} />
          {file.origin === 'assistant_doc' ? (
            <Badge tone="primary">
              <Sparkles className="size-3" aria-hidden /> Asistan hazırladı
            </Badge>
          ) : null}
          {file.origin === 'automation' ? (
            <Badge tone="primary">
              <WandSparkles className="size-3" aria-hidden /> Not otomasyonu
            </Badge>
          ) : null}
          {file.starredAt ? (
            <Badge tone="warning">
              <Star className="size-3" aria-hidden /> Yıldızlı
            </Badge>
          ) : null}
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-3">
          <Cover vm={vm} file={file} />
          <FileEditCard key={file.id} vm={vm} file={file} />
          <NoteCard vm={vm} fileId={file.id} />
        </div>

        <aside className="space-y-3" aria-label="Dosya eylemleri">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2 [&>*]:flex-1">
              {type !== 'link' ? (
                <Button variant="secondary" icon={Download} loading={actions.busyId === file.id} onClick={() => actions.download(file)}>
                  İndir
                </Button>
              ) : null}
              <Button variant="secondary" icon={file.starredAt ? StarOff : Star} onClick={() => actions.star([file], file.starredAt === null)}>
                {file.starredAt ? 'Yıldızı kaldır' : 'Yıldızla'}
              </Button>
            </div>
            <div className="[&_button]:w-full">
              <AskMenuButton files={[file]} actions={actions} />
            </div>
            {type === 'pdf' && (file.origin !== 'automation' || examsOn) ? (
              <div className="flex flex-wrap gap-2 [&>*]:flex-1">
                {file.origin !== 'automation' ? (
                  <Link to={automationPath({ clean: file.id })} className={buttonStyles({ variant: 'secondary' })} title="El yazısını temiz bir LaTeX notuna çevir">
                    <WandSparkles className="size-4" aria-hidden />
                    Temize çek
                  </Link>
                ) : null}
                {examsOn ? (
                  <Link to={automationPath({ tab: 'exam', source: file.id })} className={buttonStyles({ variant: 'secondary' })} title="Bu PDF’ten cevap anahtarlı sınav hazırla">
                    <NotebookPen className="size-4" aria-hidden />
                    Sınav hazırla
                  </Link>
                ) : null}
              </div>
            ) : null}
            {reading?.canScan ? (
              <Button fullWidth variant="ghost" icon={ScanText} loading={actions.scanning.has(file.id)} onClick={() => actions.scan(file)}>
                {type === 'image' ? 'Şimdi tara' : 'El yazısını şimdi tara'}
              </Button>
            ) : null}
          </div>

          <LinksCard vm={vm} file={file} />

          <Card>
            <CardHeader icon={Info} title="Bilgiler" />
            <dl className="divide-y divide-border border-t border-border px-4">
              <InfoRow label="Eklendi">{formatLongDate(localDateOf(file.createdAt))}</InfoRow>
              <InfoRow label="Nereden">{ORIGIN_LABEL[file.origin]}</InfoRow>
              {file.sizeBytes ? <InfoRow label="Boyut">{formatBytes(file.sizeBytes)}</InfoRow> : null}
              {reading ? (
                <InfoRow label="Asistan okuması">
                  <span className="block">{reading.label}</span>
                  <span className="block text-xs text-fg-muted">{reading.hint}</span>
                </InfoRow>
              ) : null}
              {file.kind === 'link' && file.url ? (
                <InfoRow label="Adres">
                  <a href={file.url} target="_blank" rel="noopener noreferrer" className="break-all text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                    {file.url}
                  </a>
                </InfoRow>
              ) : null}
            </dl>
          </Card>
        </aside>
      </div>

      <FilePreviewDialog
        file={preview?.file ?? null}
        url={preview?.url ?? null}
        onClose={actions.closePreview}
        onDownload={() => preview && actions.download(preview.file)}
        actions={preview ? <AskMenuButton files={[preview.file]} actions={actions} side="top" /> : null}
      />
    </div>
  );
}

