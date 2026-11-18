import { OutsideAiButton } from '@entities/outside-ai';
import { buttonStyles, IconButton, SegmentedControl } from '@shared/ui';
import { Minus, Plus, Sparkles, TriangleAlert, X } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router';
import type { ExamAnalysisPageModel, ExamFormat, ExamLevel } from '../model/useExamAnalysisPage';

const FORMAT_OPTIONS: readonly { value: ExamFormat; label: string }[] = [
  { value: 'print', label: 'Yazdırılabilir' },
  { value: 'quiz', label: 'Burada çöz' },
];
const LEVEL_OPTIONS: readonly { value: ExamLevel; label: string }[] = [
  { value: 'same', label: 'Aynı zorluk' },
  { value: 'harder', label: 'Daha zor' },
];

/**
 * The questions picked across papers, in the order they were picked (Q1,
 * Q2… in the assistant's box), and what the new exam should be. Kept low:
 * the papers stay visible above it. One tap opens the assistant with all of
 * it written in; the student sends it.
 */
export function SelectionTray({ vm }: { vm: ExamAnalysisPageModel }) {
  const { tray } = vm;
  const shown = tray.picked.length > 0;

  // While the tray is up, toasts sit above it rather than over its button.
  useEffect(() => {
    if (!shown) return;
    document.documentElement.style.setProperty('--toast-offset', '8rem');
    return () => {
      document.documentElement.style.removeProperty('--toast-offset');
    };
  }, [shown]);

  if (!shown) return null;
  // A question with no topic gives the assistant nothing to write an exam on: said before it is asked.
  const untagged = tray.picked.flatMap((question, index) => (question.topicId ? [] : [`Q${index + 1}`]));

  return (
    <div
      role="region"
      aria-label="Seçilen sorular"
      className="sticky bottom-3 z-20 mx-auto mt-6 w-full max-w-5xl animate-slide-up rounded-2xl border border-primary/30 bg-surface/95 px-3 py-2.5 shadow-raised backdrop-blur"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-on-primary">
          <Sparkles className="size-4" aria-hidden />
        </span>
        <p className="shrink-0 text-sm font-semibold text-fg">{tray.picked.length} soru seçildi</p>
        <ol className="flex min-w-0 flex-1 flex-wrap gap-1">
          {tray.picked.map((question, index) => (
            <li
              key={question.id}
              className="inline-flex h-7 max-w-56 items-center gap-1 rounded-full bg-warning-muted pr-1 pl-2 text-xs text-warning"
              title={`${tray.paperLabel(question)} · Soru ${question.number}: ${question.body.slice(0, 160)}`}
            >
              <span className="font-semibold tabular-nums">Q{index + 1}</span>
              <span className="truncate text-fg">
                {tray.paperLabel(question)} · {question.number}
              </span>
              <button
                type="button"
                onClick={() => tray.toggle(question.id)}
                aria-label={`Soru ${question.number} sepetten çıksın`}
                className="rounded-full p-0.5 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ol>
        <button type="button" onClick={tray.clear} className="shrink-0 text-xs font-medium text-fg-muted hover:text-fg">
          Temizle
        </button>
      </div>

      {untagged.length > 0 ? (
        <p role="note" className="mt-2 flex items-start gap-2 rounded-lg bg-warning-muted px-2.5 py-1.5 text-xs text-fg">
          <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
          <span>
            <span className="font-medium">
              {untagged.length === tray.picked.length ? 'Seçtiğin soruların konusu etiketlenmemiş.' : `${untagged.join(', ')} için konu etiketlenmemiş.`}
            </span>{' '}
            Asistan konusu belli olmayan sorulardan sınav hazırlayamaz: soruya konu ata ya da asistanda @ ile konuyu ekle.
          </span>
        </p>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-2">
        <div className="flex items-center gap-1">
          <span className="text-xs text-fg-muted">Soru</span>
          <IconButton icon={Minus} size="sm" label="Bir soru az" disabled={tray.count <= 1} onClick={() => tray.setCount(tray.count - 1)} />
          <span className="w-6 text-center text-sm font-semibold tabular-nums">{tray.count}</span>
          <IconButton icon={Plus} size="sm" label="Bir soru çok" disabled={tray.count >= 20} onClick={() => tray.setCount(tray.count + 1)} />
        </div>
        <SegmentedControl<ExamFormat> label="Biçim" options={FORMAT_OPTIONS} value={tray.format} onChange={tray.setFormat} />
        <SegmentedControl<ExamLevel> label="Zorluk" options={LEVEL_OPTIONS} value={tray.level} onChange={tray.setLevel} />
        {tray.assistantLink ? (
          <Link to={tray.assistantLink} className={`${buttonStyles()} ml-auto`}>
            <Sparkles className="size-4" aria-hidden />
            Asistana sınav hazırlat
          </Link>
        ) : null}
        {tray.examAsk ? <OutsideAiButton text={tray.examAsk.text} refs={tray.examAsk.refs} needs="files" /> : null}
      </div>
    </div>
  );
}
