import type { FeynmanReviewArtifact } from '@contracts/assistant.contract';
import type { Mentionables } from '@entities/assistant';
import { useAttachmentsByIds } from '@entities/attachment';
import { useModuleOpen } from '@entities/profile';
import { useAddMistake } from '@entities/topic-mistake';
import { useChatActions } from '@features/assistant-cards';
import { type NoteDraft, SaveNoteDialog, useNoteActions } from '@features/file-library';
import { topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, type BadgeTone, Button } from '@shared/ui';
import { BookMarked, Brain, CheckCheck, CircleCheck, CircleHelp, CircleX, Compass, ExternalLink, ImageIcon, NotebookPen, Send, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { feynmanNoteDraft } from '../model/toNote';

function CoverageRing({ value }: { value: number }) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const tone = value >= 75 ? 'stroke-success' : value >= 50 ? 'stroke-warning' : 'stroke-danger';
  return (
    <div className="relative size-24 shrink-0">
      <svg viewBox="0 0 80 80" className="size-24 -rotate-90" aria-hidden>
        <circle cx="40" cy="40" r={radius} fill="none" strokeWidth="8" className="stroke-surface-muted" />
        <circle cx="40" cy="40" r={radius} fill="none" strokeWidth="8" strokeLinecap="round" className={cn(tone, 'transition-all duration-700')} strokeDasharray={circumference} strokeDashoffset={circumference * (1 - value / 100)} />
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-bold text-fg tabular-nums">%{value}</span>
        <span className="text-xs text-fg-muted">kapsama</span>
      </span>
    </div>
  );
}

const PRE_Q_VERDICT: Record<'correct' | 'partial' | 'wrong' | 'missing', { label: string; tone: BadgeTone }> = {
  correct: { label: 'Doğru', tone: 'success' },
  partial: { label: 'Kısmi', tone: 'warning' },
  wrong: { label: 'Yanlış', tone: 'danger' },
  missing: { label: 'Eksik', tone: 'neutral' },
};

/** The verdict on one explanation: what it carried, what it left out, what it got wrong. */
function Review({ artifact, topicTitle, messageId }: { artifact: FeynmanReviewArtifact; topicTitle: string; messageId: string | null }) {
  const addMistake = useAddMistake();
  const bookOpen = useModuleOpen('notebook');
  const notesOpen = useModuleOpen('notes');
  const noteActions = useNoteActions();
  const photos = useAttachmentsByIds(artifact.attachmentIds);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [picked, setPicked] = useState<Set<number>>(() => new Set(artifact.suggestedMistakes.map((_, index) => index)));
  const [written, setWritten] = useState<Set<number>>(new Set());

  const writeMistakes = () => {
    const todo = [...picked].filter((index) => !written.has(index));
    for (const index of todo) {
      const entry = artifact.suggestedMistakes[index];
      if (!entry) continue;
      addMistake.mutate(
        { id: crypto.randomUUID(), topicId: artifact.topicId, body: entry.body, concept: null },
        {
          onSuccess: () => setWritten((current) => new Set(current).add(index)),
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      );
    }
    if (todo.length > 0) showToast(`${todo.length} madde hata defterine yazıldı.`, 'success');
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4 rounded-xl border border-border bg-surface p-4 shadow-soft">
        <CoverageRing value={artifact.coverage} />
        <div className="min-w-0">
          <Link to={topicPath(artifact.topicId)} className="text-lg font-semibold text-fg hover:text-primary">
            {topicTitle}
          </Link>
          <p className="mt-1 text-sm text-fg-muted">{artifact.nextStep}</p>
        </div>
      </div>

      {(photos.data?.length ?? 0) > 0 ? (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-fg">
            <ImageIcon className="size-4 text-fg-muted" aria-hidden /> İncelenen kâğıt / dosyalar
          </h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {(photos.data ?? []).map((file) => {
              const isImg = file.mimeType.startsWith('image/');
              return file.signedUrl ? (
                <a
                  key={file.id}
                  href={file.signedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="group overflow-hidden rounded-lg border border-border bg-surface hover:border-primary"
                >
                  {isImg ? (
                    <img
                      src={file.signedUrl}
                      alt={file.title}
                      className="h-32 w-full object-cover transition-transform group-hover:scale-[1.02]"
                    />
                  ) : (
                    <div className="flex h-20 items-center justify-center bg-surface-muted/40 text-xs text-fg-muted">
                      <ExternalLink className="mr-2 size-3.5" aria-hidden /> PDF / Belge
                    </div>
                  )}
                  <p className="truncate px-2 py-2 text-xs text-fg-muted">{file.title}</p>
                </a>
              ) : (
                <div key={file.id} className="rounded-lg border border-border px-3 py-2 text-xs text-fg-muted">
                  {file.title}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {(artifact.preQuestionCheck?.length ?? 0) > 0 ? (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-primary">
            <Compass className="size-4" aria-hidden /> Brifing ön soru kontrolü
          </h3>
          <ul className="space-y-2">
            {(artifact.preQuestionCheck ?? []).map((item, idx) => {
              const meta = PRE_Q_VERDICT[item.verdict];
              return (
                <li key={idx} className="rounded-lg border border-border bg-surface px-3 py-2 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium text-fg">{item.question}</p>
                    <Badge tone={meta.tone} className="shrink-0">
                      {meta.label}
                    </Badge>
                  </div>
                  {item.studentAnswer ? (
                    <p className="mt-1 text-xs text-fg-muted italic">Ön cevabın: “{item.studentAnswer}”</p>
                  ) : null}
                  {item.note ? <p className="mt-1 text-xs text-fg-muted">{item.note}</p> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {(artifact.closedSinceLast?.length ?? 0) > 0 ? (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-success">
            <CheckCheck className="size-4" aria-hidden /> Önceki incelemeden kapanan eksikler
          </h3>
          <ul className="space-y-1">
            {(artifact.closedSinceLast ?? []).map((item) => (
              <li key={item} className="rounded-lg bg-success-muted/50 px-3 py-2 text-sm text-fg">
                {item}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {(artifact.stillMissing?.length ?? 0) > 0 ? (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-danger">
            <TriangleAlert className="size-4" aria-hidden /> Hâlâ eksik kalanlar
          </h3>
          <ul className="space-y-1">
            {(artifact.stillMissing ?? []).map((item) => (
              <li key={item} className="rounded-lg border-l-[3px] border-danger bg-danger-muted/35 px-3 py-2 text-sm text-fg">
                {item}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {artifact.covered.length > 0 ? (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-success">
            <CircleCheck className="size-4" aria-hidden /> Doğru anlattıkların
          </h3>
          <ul className="space-y-1">
            {artifact.covered.map((item) => (
              <li key={item} className="rounded-lg bg-success-muted/50 px-3 py-2 text-sm text-fg">
                {item}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {artifact.missing.length > 0 ? (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-warning">
            <CircleHelp className="size-4" aria-hidden /> Eksik kalanlar
          </h3>
          <ul className="space-y-2">
            {artifact.missing.map((item) => (
              <li key={item.point} className={cn('rounded-lg border-l-[3px] px-3 py-2', item.major ? 'border-danger bg-danger-muted/40' : 'border-warning bg-warning-muted/40')}>
                <p className="text-sm font-medium text-fg">
                  {item.point} {item.major ? <Badge tone="danger" className="ml-1 h-5 px-2 text-xs">temel</Badge> : null}
                </p>
                <p className="text-xs text-fg-muted">{item.why}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {artifact.misconceptions.length > 0 ? (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-danger">
            <CircleX className="size-4" aria-hidden /> Yanlış ifadeler
          </h3>
          <ul className="space-y-2">
            {artifact.misconceptions.map((item) => (
              <li key={item.claim} className="rounded-lg border border-border px-3 py-2 text-sm">
                <p className="text-fg-muted line-through decoration-danger/60">“{item.claim}”</p>
                <p className="mt-0.5 text-fg">→ {item.correction}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {bookOpen && artifact.suggestedMistakes.length > 0 ? (
        <section className="rounded-xl border border-primary/25 bg-primary-muted/30 p-3">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-fg">
            <BookMarked className="size-4 text-fg-muted" aria-hidden /> Hata defterine yazılacaklar
          </h3>
          <ul className="space-y-2">
            {artifact.suggestedMistakes.map((entry, index) => (
              <li key={entry.body}>
                <label className={cn('flex items-start gap-2 text-sm', written.has(index) && 'opacity-60')}>
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-primary"
                    disabled={written.has(index)}
                    checked={picked.has(index)}
                    onChange={(event) =>
                      setPicked((current) => {
                        const next = new Set(current);
                        if (event.target.checked) next.add(index);
                        else next.delete(index);
                        return next;
                      })
                    }
                  />
                  <span className="text-fg">
                    {entry.body} {written.has(index) ? <span className="text-xs text-success">· yazıldı</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button
            size="sm"
            className="mt-3"
            icon={BookMarked}
            loading={addMistake.isPending}
            disabled={[...picked].every((index) => written.has(index))}
            onClick={writeMistakes}
          >
            Seçilenleri hata defterine yaz
          </Button>
        </section>
      ) : null}
      {messageId && notesOpen ? (
        <Button size="sm" variant="secondary" icon={NotebookPen} onClick={() => setNoteDraft(feynmanNoteDraft(messageId, artifact, topicTitle))}>
          Nota aktar (Feynman kağıdı)
        </Button>
      ) : null}
      <SaveNoteDialog draft={noteDraft} actions={noteActions} onClose={() => setNoteDraft(null)} />
    </div>
  );
}

/**
 * "Feynman kontrolcüsü": the student's explanation (typed here, or a photo of
 * the page dropped into the message box) against the syllabus and the topic's
 * own material; the gaps go into the mistake book with one tap.
 */
export function FeynmanTab({ artifact, messageId = null, mentionables }: { artifact: FeynmanReviewArtifact | null; messageId?: string | null; mentionables: Mentionables | undefined }) {
  const actions = useChatActions();
  const [topicId, setTopicId] = useState(artifact?.topicId ?? '');
  const [text, setText] = useState('');
  const topics = useMemo(() => {
    const courseName = new Map((mentionables?.courses ?? []).map((course) => [course.id, course.name]));
    return [...(mentionables?.topics ?? [])]
      .sort((a, b) => (courseName.get(a.courseId) ?? '').localeCompare(courseName.get(b.courseId) ?? '', 'tr') || (a.week ?? 99) - (b.week ?? 99) || a.position - b.position)
      .map((topic) => ({ ...topic, courseName: courseName.get(topic.courseId) ?? '' }));
  }, [mentionables]);
  const topic = topics.find((row) => row.id === topicId);
  const reviewedTitle = artifact ? (topics.find((row) => row.id === artifact.topicId)?.title ?? 'Konu') : '';

  const start = (send: boolean) => {
    if (!topic) return;
    actions.ask({
      text: send ? text.trim() : text.trim() || `${topic.title} konusunu kendi cümlelerimle anlatıyorum (fotoğrafı ekledim):`,
      intent: 'feynman',
      refs: [{ kind: 'topic', id: topic.id, label: topic.title, detail: topic.courseName, group: 'Konular' }],
      send,
    });
    if (send) setText('');
  };

  return (
    <div className="space-y-3">
      {artifact ? <Review key={artifact.id} artifact={artifact} topicTitle={reviewedTitle} messageId={messageId} /> : null}

      <section className="rounded-xl border border-border bg-surface p-4 shadow-soft">
        <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold text-fg">
          <Brain className="size-4 text-fg-muted" aria-hidden /> {artifact ? 'Yeni bir anlatım kontrol et' : 'Feynman anlatımını kontrol et'}
        </h3>
        <p className="mb-3 text-xs text-fg-muted">
          Konuyu boş kâğıda anlattıysan buraya yaz ya da fotoğrafını mesaj kutusuna sürükle. Anlatımın izlence ve konunun ekleriyle karşılaştırılır.
        </p>
        <label className="mb-2 block text-xs font-medium text-fg-muted">
          Konu
          <select
            value={topicId}
            onChange={(event) => setTopicId(event.target.value)}
            className="mt-1 block h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg"
          >
            <option value="">Konu seç…</option>
            {topics.map((row) => (
              <option key={row.id} value={row.id}>
                {row.courseName} › {row.week ? `${row.week}. hafta · ` : ''}
                {row.title}
              </option>
            ))}
          </select>
        </label>
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={7}
          placeholder="Bir yeni başlayana anlatır gibi, kendi cümlelerinle…"
          className="block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm leading-relaxed text-fg outline-none focus:border-primary"
        />
        {!topic ? (
          <p className="mt-2 flex items-center gap-2 text-xs text-warning">
            <TriangleAlert className="size-3.5" aria-hidden /> Önce konuyu seç.
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" icon={Send} disabled={!topic || text.trim().length < 20 || actions.busy} onClick={() => start(true)}>
            Kontrol et
          </Button>
          <Button size="sm" variant="secondary" disabled={!topic || actions.busy} onClick={() => start(false)}>
            Fotoğrafla göndereceğim
          </Button>
        </div>
      </section>
    </div>
  );
}
