import { PAST_EXAM_KIND_LABELS, PAST_QUESTION_KIND_LABELS, type PastExamKind, type PastQuestionKind } from '@contracts/past-exam.contract';
import { attachmentRepository } from '@entities/attachment';
import {
  type CourseTopicRef,
  isAnalyzing,
  paperMeta,
  paperName,
  type PastPaper,
  type PastQuestion,
  questionPreview,
  useAddQuestion,
  useRemoveAnalysis,
  useRemoveQuestion,
  useUpdatePaper,
  useUpdateQuestion,
} from '@entities/past-exam';
import { filePath } from '@shared/config';
import { confirmAction } from '@shared/lib/confirm';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Callout, Card, Dialog, IconButton, Menu, MenuItem, MenuSeparator, Spinner, TextArea, TextField } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { ChevronDown, ExternalLink, FileText, MoreHorizontal, PencilLine, Plus, RefreshCw, ScanText, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { ExamAnalysisPageModel } from '../model/useExamAnalysisPage';

const selectClass =
  'h-8 max-w-56 rounded-md border border-border bg-surface px-2 text-xs text-fg hover:border-border-strong focus-visible:border-primary focus-visible:outline-none';

export interface PaperCardProps {
  paper: PastPaper;
  questions: PastQuestion[];
  topics: CourseTopicRef[];
  vm: ExamAnalysisPageModel;
}

/**
 * One past paper: its name and how it was read, its questions as numbered
 * chips to pick for a new exam, and — opened — each question's text, topic,
 * points and kind, all of which the student can correct.
 */
export function PaperCard({ paper, questions, topics, vm }: PaperCardProps) {
  // Open when the student opened it — or when it holds the question in view, or the questions without a topic.
  const [chosen, setOpen] = useState<boolean | null>(null);
  const navigate = useNavigate();
  const [editingPaper, setEditingPaper] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<PastQuestion | 'new' | null>(null);
  const removeAnalysis = useRemoveAnalysis();
  const updateQuestion = useUpdateQuestion();
  const ref = useRef<HTMLElement>(null);
  const analysis = paper.analysis;
  const running = isAnalyzing(paper);
  const meta = paperMeta(paper);
  const shown = vm.onlyUnassigned ? questions.filter((question) => !question.topicId) : questions;

  const open = chosen ?? (vm.focusPaper === paper.attachmentId || (vm.onlyUnassigned && questions.some((question) => !question.topicId)));
  useEffect(() => {
    if (vm.focusPaper === paper.attachmentId) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [vm.focusPaper, paper.attachmentId]);

  const openFile = async () => {
    if (!paper.storagePath) return;
    try {
      window.open(await attachmentRepository.signedUrl('attachments', paper.storagePath), '_blank', 'noopener,noreferrer');
    } catch (error) {
      showToast(describeError(error).message, 'danger');
    }
  };

  const deleteAnalysis = async () => {
    const confirmed = await confirmAction({
      title: 'Analiz silinsin mi?',
      message: 'Soruları ve düzeltmelerin silinir; dosya Dosyalar\'da kalır. İstersen yeniden sorulara ayırabilirsin.',
      confirmLabel: 'Analizi sil',
      tone: 'danger',
    });
    if (confirmed) removeAnalysis.mutate(paper.attachmentId, { onError: (error) => showToast(describeError(error).message, 'danger') });
  };

  return (
    <Card ref={ref} className={cn(vm.focusPaper === paper.attachmentId && 'ring-2 ring-primary/40')}>
      <header className="flex items-start gap-3 px-5 pt-4 pb-3">
        <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-danger-muted text-danger">
          <FileText className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold text-fg">{paperName(paper)}</h3>
          <p className="mt-0.5 text-xs text-fg-muted">
            {[
              meta,
              analysis?.status === 'done' ? `${analysis.questionCount} soru` : null,
              analysis?.pages ? `${analysis.pages} sayfa` : null,
              analysis?.method === 'ocr' ? 'taranarak okundu' : analysis?.method === 'text' ? 'basılı metninden okundu' : null,
              paperName(paper) !== paper.title ? paper.title : null,
            ]
              .filter(Boolean)
              .join(' · ') || 'Henüz sorularına ayrılmadı'}
          </p>
        </div>
        {running ? (
          <Badge tone="primary">
            <Spinner className="size-3" /> Ayrılıyor
          </Badge>
        ) : analysis?.status === 'failed' ? (
          <Badge tone="danger">Ayrılamadı</Badge>
        ) : null}
        <Menu
          label={`${paperName(paper)} için seçenekler`}
          trigger={(props) => <IconButton {...props} icon={MoreHorizontal} size="sm" label={`${paperName(paper)} için seçenekler`} />}
        >
          <MenuItem icon={FileText} onSelect={() => void navigate(filePath(paper.attachmentId))}>
            Dosya sayfası
          </MenuItem>
          <MenuItem icon={ExternalLink} onSelect={() => void openFile()}>
            Dosyayı yeni sekmede aç
          </MenuItem>
          {analysis ? (
            <MenuItem icon={PencilLine} onSelect={() => setEditingPaper(true)}>
              Adını, türünü, yılını düzenle
            </MenuItem>
          ) : null}
          <MenuItem icon={RefreshCw} disabled={running} onSelect={() => vm.analyze(paper.attachmentId)}>
            {analysis?.status === 'done' ? 'Yeniden sorulara ayır' : 'Sorulara ayır'}
          </MenuItem>
          {analysis ? (
            <>
              <MenuSeparator />
              <MenuItem icon={Trash2} tone="danger" onSelect={() => void deleteAnalysis()}>
                Analizi sil
              </MenuItem>
            </>
          ) : null}
        </Menu>
      </header>

      {running ? (
        <p className="flex items-center gap-2 px-5 pb-4 text-sm text-fg-muted">
          <Spinner className="size-4" />
          Kağıt okunuyor ve sorularına ayrılıyor. Taranmış bir kağıtsa bir iki dakika sürebilir; sayfadan ayrılabilirsin.
        </p>
      ) : !analysis ? (
        <div className="flex flex-wrap items-center gap-3 px-5 pb-4">
          <p className="min-w-0 flex-1 text-sm text-fg-muted">Bu kağıt Dosyalar'da “Sınav” olarak duruyor ama henüz sorularına ayrılmadı.</p>
          <Button size="sm" icon={ScanText} onClick={() => vm.analyze(paper.attachmentId)}>
            Sorulara ayır
          </Button>
        </div>
      ) : analysis.status === 'failed' ? (
        <div className="px-5 pb-4">
          <Callout
            tone="danger"
            actions={
              <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => vm.analyze(paper.attachmentId)}>
                Tekrar dene
              </Button>
            }
          >
            {analysis.error ?? 'Kağıt sorularına ayrılamadı.'}
          </Callout>
        </div>
      ) : (
        <>
          <div className="px-5 pb-3">
            <p className="mb-2 text-xs text-fg-muted">Yeni sınavın örneği olacak soruları seç:</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${paperName(paper)} soruları`}>
              {questions.map((question) => {
                const picked = vm.tray.isPicked(question.id);
                return (
                  <button
                    key={question.id}
                    type="button"
                    aria-pressed={picked}
                    onClick={() => vm.tray.toggle(question.id)}
                    title={`${questionPreview(question.body, 200)}${question.topicTitle ? ` — ${question.topicTitle}` : ''}`}
                    className={cn(
                      'inline-flex h-9 min-w-9 items-center justify-center rounded-lg border px-2.5 text-sm font-semibold tabular-nums transition-all',
                      picked
                        ? 'border-primary bg-primary text-on-primary shadow-soft'
                        : question.topicId
                          ? 'border-border bg-surface text-fg hover:border-primary hover:text-primary'
                          : 'border-dashed border-border-strong bg-surface text-fg-muted hover:border-primary hover:text-primary',
                      vm.focusQuestion === question.id && !picked && 'ring-2 ring-primary/50',
                    )}
                  >
                    {question.number}
                  </button>
                );
              })}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="flex w-full items-center gap-2 border-t border-border px-5 py-2.5 text-left text-[13px] font-medium text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
            {open ? 'Soruları gizle' : `Soruları göster ve düzelt (${questions.length})`}
          </button>
          {open ? (
            <div className="border-t border-border">
              <ul className="divide-y divide-border">
                {shown.map((question) => (
                  <QuestionRow
                    key={question.id}
                    question={question}
                    topics={topics}
                    picked={vm.tray.isPicked(question.id)}
                    focused={vm.focusQuestion === question.id}
                    onToggle={() => vm.tray.toggle(question.id)}
                    onTopic={(topicId) =>
                      updateQuestion.mutate({ id: question.id, changes: { topicId } }, { onError: (error) => showToast(describeError(error).message, 'danger') })
                    }
                    onEdit={() => setEditingQuestion(question)}
                  />
                ))}
              </ul>
              {shown.length === 0 ? <p className="px-5 py-3 text-sm text-fg-muted">Bu kağıtta konusu belli olmayan soru yok.</p> : null}
              <div className="px-5 py-3">
                <Button size="sm" variant="ghost" icon={Plus} onClick={() => setEditingQuestion('new')}>
                  Eksik bir soruyu elle ekle
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}
      {editingPaper && analysis ? <PaperDialog paper={paper} onClose={() => setEditingPaper(false)} /> : null}
      {editingQuestion ? (
        <QuestionDialog
          paper={paper}
          question={editingQuestion === 'new' ? null : editingQuestion}
          position={questions.length}
          topics={topics}
          onClose={() => setEditingQuestion(null)}
        />
      ) : null}
    </Card>
  );
}

function QuestionRow({
  question,
  topics,
  picked,
  focused,
  onToggle,
  onTopic,
  onEdit,
}: {
  question: PastQuestion;
  topics: CourseTopicRef[];
  picked: boolean;
  focused: boolean;
  onToggle: () => void;
  onTopic: (topicId: string | null) => void;
  onEdit: () => void;
}) {
  const [expanded, setExpanded] = useState(focused);
  return (
    <li className={cn('px-5 py-3', focused && 'bg-primary-muted/40')}>
      <div className="flex flex-wrap items-center gap-2">
        <input type="checkbox" checked={picked} onChange={onToggle} aria-label={`Soru ${question.number} seçili`} className="size-4 accent-[var(--primary)]" />
        <button type="button" onClick={() => setExpanded((value) => !value)} className="text-sm font-semibold text-fg hover:text-primary">
          Soru {question.number}
        </button>
        {question.points !== null ? <Badge>{question.points.toLocaleString('tr-TR')} puan</Badge> : null}
        <Badge tone="neutral">{PAST_QUESTION_KIND_LABELS[question.kind]}</Badge>
        <span className="flex-1" />
        <select
          aria-label={`Soru ${question.number} konusu`}
          value={question.topicId ?? ''}
          onChange={(event) => onTopic(event.target.value || null)}
          className={cn(selectClass, !question.topicId && 'border-dashed text-fg-muted')}
        >
          <option value="">Konusu belli değil</option>
          {topics.map((topic) => (
            <option key={topic.id} value={topic.id}>
              {topic.weekNumber !== null ? `${topic.weekNumber}. hafta · ` : ''}
              {topic.title}
            </option>
          ))}
        </select>
        <IconButton icon={PencilLine} size="sm" label={`Soru ${question.number} metnini düzenle`} onClick={onEdit} />
      </div>
      {expanded ? (
        <div className="mt-2 rounded-lg bg-surface-muted/60 p-3 text-sm">
          <Markdown compact>{question.body}</Markdown>
          {question.concepts.length > 0 ? <p className="mt-2 text-xs text-fg-muted">Ölçtüğü: {question.concepts.join(' · ')}</p> : null}
        </div>
      ) : (
        <button type="button" onClick={() => setExpanded(true)} className="mt-1 line-clamp-2 text-left text-[13px] text-fg-muted hover:text-fg">
          {questionPreview(question.body, 220)}
        </button>
      )}
    </li>
  );
}

function PaperDialog({ paper, onClose }: { paper: PastPaper; onClose: () => void }) {
  const update = useUpdatePaper();
  const [label, setLabel] = useState(paper.analysis?.label ?? '');
  const [kind, setKind] = useState<PastExamKind | ''>(paper.analysis?.examKind ?? '');
  const [year, setYear] = useState(paper.analysis?.examYear ? String(paper.analysis.examYear) : '');
  const yearValue = year.trim() === '' ? null : Number.parseInt(year, 10);
  const yearValid = yearValue === null || (Number.isInteger(yearValue) && yearValue >= 1990 && yearValue <= 2100);
  return (
    <Dialog
      open
      onClose={onClose}
      title="Sınavın bilgileri"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button
            disabled={!yearValid}
            loading={update.isPending}
            onClick={() =>
              update.mutate(
                { attachmentId: paper.attachmentId, changes: { label: label.trim() || null, examKind: kind || null, examYear: yearValue } },
                { onSuccess: onClose, onError: (error) => showToast(describeError(error).message, 'danger') },
              )
            }
          >
            Kaydet
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextField label="Adı" value={label} onChange={(event) => setLabel(event.target.value)} placeholder={paper.title} hint="Boş bırakırsan dosyanın adı görünür." />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="paper-kind" className="text-[13px] font-medium text-fg">
            Türü
          </label>
          <select id="paper-kind" value={kind} onChange={(event) => setKind(event.target.value as PastExamKind | '')} className="h-10 rounded-lg border border-border bg-surface px-3 text-[15px]">
            <option value="">Bilinmiyor</option>
            {(Object.keys(PAST_EXAM_KIND_LABELS) as PastExamKind[]).map((value) => (
              <option key={value} value={value}>
                {PAST_EXAM_KIND_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
        <TextField label="Yılı" inputMode="numeric" value={year} onChange={(event) => setYear(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))} error={yearValid ? null : '1990–2100 arası bir yıl yaz.'} />
      </div>
    </Dialog>
  );
}

function QuestionDialog({
  paper,
  question,
  position,
  topics,
  onClose,
}: {
  paper: PastPaper;
  question: PastQuestion | null;
  position: number;
  topics: CourseTopicRef[];
  onClose: () => void;
}) {
  const update = useUpdateQuestion();
  const add = useAddQuestion();
  const remove = useRemoveQuestion();
  const [number, setNumber] = useState(question?.number ?? String(position + 1));
  const [body, setBody] = useState(question?.body ?? '');
  const [points, setPoints] = useState(question?.points !== null && question?.points !== undefined ? String(question.points) : '');
  const [kind, setKind] = useState<PastQuestionKind>(question?.kind ?? 'other');
  const [topicId, setTopicId] = useState<string | null>(question?.topicId ?? null);
  const pointsValue = points.trim() === '' ? null : Number(points.replace(',', '.'));
  const valid = number.trim().length > 0 && body.trim().length > 0 && (pointsValue === null || (Number.isFinite(pointsValue) && pointsValue >= 0 && pointsValue <= 1000));
  const fail = (error: unknown) => showToast(describeError(error).message, 'danger');

  const save = () => {
    if (!valid) return;
    if (question) {
      update.mutate({ id: question.id, changes: { number, body, points: pointsValue, kind, topicId } }, { onSuccess: onClose, onError: fail });
    } else {
      add.mutate({ attachmentId: paper.attachmentId, position, number, body, topicId, points: pointsValue, kind }, { onSuccess: onClose, onError: fail });
    }
  };
  const deleteQuestion = async () => {
    if (!question) return;
    const confirmed = await confirmAction({ title: `Soru ${question.number} silinsin mi?`, message: 'Yalnızca bu analizden çıkar; dosya değişmez.', confirmLabel: 'Sil', tone: 'danger' });
    if (confirmed) remove.mutate(question.id, { onSuccess: onClose, onError: fail });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={question ? `Soru ${question.number}` : 'Soru ekle'}
      description={paperName(paper)}
      size="lg"
      footer={
        <>
          {question ? (
            <Button variant="danger-soft" icon={Trash2} className="mr-auto" onClick={() => void deleteQuestion()}>
              Sil
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button disabled={!valid} loading={update.isPending || add.isPending} onClick={save}>
            Kaydet
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-[6rem_6rem_minmax(0,1fr)] gap-3">
          <TextField label="Numara" value={number} onChange={(event) => setNumber(event.target.value.slice(0, 12))} />
          <TextField label="Puan" inputMode="decimal" value={points} onChange={(event) => setPoints(event.target.value.slice(0, 7))} />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="question-kind" className="text-[13px] font-medium text-fg">
              Türü
            </label>
            <select id="question-kind" value={kind} onChange={(event) => setKind(event.target.value as PastQuestionKind)} className="h-10 rounded-lg border border-border bg-surface px-3 text-[15px]">
              {(Object.keys(PAST_QUESTION_KIND_LABELS) as PastQuestionKind[]).map((value) => (
                <option key={value} value={value}>
                  {PAST_QUESTION_KIND_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="question-topic" className="text-[13px] font-medium text-fg">
            Konu
          </label>
          <select id="question-topic" value={topicId ?? ''} onChange={(event) => setTopicId(event.target.value || null)} className="h-10 rounded-lg border border-border bg-surface px-3 text-[15px]">
            <option value="">Konusu belli değil</option>
            {topics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.title}
              </option>
            ))}
          </select>
        </div>
        <TextArea label="Metni" rows={8} value={body} onChange={(event) => setBody(event.target.value)} hint="Markdown; formüller $…$ arasında." />
      </div>
    </Dialog>
  );
}
