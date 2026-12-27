import type { PastQuestionKind } from '@contracts/past-exam.contract';
import { inNumber, type Suggestion } from '@entities/past-exam';
import { OutsideAiButton } from '@entities/outside-ai';
import { assistantAskPath, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Button, buttonStyles, Card, CardHeader, ProgressBar } from '@shared/ui';
import { BarChart3, Layers, Lightbulb, ListChecks, Sparkles, Tags, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import type { ExamAnalysisPageModel } from '../model/useExamAnalysisPage';

const KIND_COLOR: Record<PastQuestionKind, string> = {
  calculation: 'bg-primary',
  multiple_choice: 'bg-success',
  proof: 'bg-warning',
  open: 'bg-danger',
  short_answer: 'bg-fg-muted',
  other: 'bg-border-strong',
};

const pct = (share: number) => `%${Math.round(share * 100)}`;

/** Which topics the course's past exams asked, how often, with how many points. */
export function AnalysisPanel({ vm }: { vm: ExamAnalysisPageModel }) {
  const { analysis } = vm;
  if (analysis.papers === 0) return null;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader
          icon={BarChart3}
          title="Konular eski sınavlarda"
          description={`${analysis.papers} sınav · ${analysis.questions} soru${analysis.unassigned ? ` · ${analysis.unassigned} sorunun konusu belli değil` : ''}. Sıklık yalnızca bilgi içindir; planına dokunmaz.`}
        />
        {analysis.topics.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-fg-muted">
            Sorular henüz konulara bağlanmadı. {vm.courseId ? 'Aşağıda her sorunun konusunu seçebilirsin.' : 'Kağıtları bir derse koyarsan konulara bağlanır.'}
          </p>
        ) : (
          <ol className="space-y-3 px-4 pb-4">
            {analysis.topics.map((topic) => (
              <li key={topic.topicId}>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <Link to={topicPath(topic.topicId)} className="min-w-0 flex-1 truncate text-sm font-medium text-fg hover:text-primary hover:underline">
                    {topic.weekNumber !== null ? <span className="mr-2 text-xs text-fg-muted">{topic.weekNumber}. hafta</span> : null}
                    {topic.title}
                  </Link>
                  <span className="text-xs text-fg-muted tabular-nums">
                    {analysis.papers} sınavın {inNumber(topic.papers)} · {topic.questions} soru
                    {topic.pointShare !== null ? ` · puanın ${pct(topic.pointShare)}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => vm.tray.pickMany(topic.questionIds)}
                    className="text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
                    title="Bu konunun bütün sorularını sepete ekle"
                  >
                    Soruları seç
                  </button>
                </div>
                <ProgressBar
                  value={topic.paperShare}
                  tone={topic.paperShare >= 0.75 ? 'warning' : 'primary'}
                  label={`${topic.title}: ${topic.papers}/${analysis.papers} sınav`}
                  className="mt-2"
                />
                {topic.lastSeen ? <p className="mt-0.5 text-xs text-fg-muted">En son: {topic.lastSeen}</p> : null}
              </li>
            ))}
          </ol>
        )}
        {analysis.untouched.length > 0 ? (
          <div className="border-t border-border px-4 py-4">
            <p className="mb-2 text-xs font-medium text-fg-muted">Hiçbir eski sınavda çıkmayan konular</p>
            <div className="flex flex-wrap gap-2">
              {analysis.untouched.map((topic) => (
                <Link key={topic.id} to={topicPath(topic.id)} className="rounded-full bg-surface-muted px-3 py-1 text-xs text-fg-muted hover:text-fg">
                  {topic.title}
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </Card>

      <div className="space-y-4">
        <Card>
          <CardHeader icon={ListChecks} title="Soru türleri" />
          <div className="space-y-3 px-4 pb-4">
            <div className="flex h-3 overflow-hidden rounded-full bg-surface-muted" role="img" aria-label="Soru türlerinin payı">
              {analysis.kinds.map((kind) => (
                <span key={kind.kind} className={KIND_COLOR[kind.kind]} style={{ width: `${kind.share * 100}%` }} title={`${kind.label}: ${kind.count}`} />
              ))}
            </div>
            <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
              {analysis.kinds.map((kind) => (
                <li key={kind.kind} className="flex items-center gap-2 text-xs text-fg-muted">
                  <span className={cn('size-2 rounded-full', KIND_COLOR[kind.kind])} aria-hidden />
                  <span className="flex-1 truncate">{kind.label}</span>
                  <span className="tabular-nums">{kind.count}</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
        {analysis.concepts.length > 0 ? (
          <Card>
            <CardHeader icon={Tags} title="Tekrar eden fikirler" description="En az iki sınavda geçenler." />
            <div className="flex flex-wrap gap-2 px-4 pb-4">
              {analysis.concepts.map((concept) => (
                <span key={concept.name} className="rounded-full bg-primary-muted px-3 py-1 text-xs text-primary">
                  {concept.name} <span className="opacity-70">· {concept.papers} sınav</span>
                </span>
              ))}
            </div>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

/** What the analysis is worth knowing, against the student's mistakes and cards — words and buttons, no plan. */
export function SuggestionList({ vm }: { vm: ExamAnalysisPageModel }) {
  if (vm.suggestions.length === 0) return null;
  const act = (suggestion: Suggestion) => {
    const action = suggestion.action;
    if (!action) return null;
    if (action.kind === 'exam') {
      const topic = vm.analysis.topics.find((row) => row.topicId === action.topicId);
      return (
        <Button size="sm" variant="secondary" icon={Sparkles} onClick={() => topic && vm.tray.pickMany(topic.questionIds)}>
          Sorularını sepete ekle
        </Button>
      );
    }
    if (action.kind === 'cards') {
      return (
        <span className="flex flex-wrap items-center gap-2">
          <Link
            to={assistantAskPath('K1 konusundan 12 kart çıkar: tanımlar, formüller ve bu konudan çıkmış sınav sorularındaki fikirler.', { kind: 'topic', id: action.topicId }, { needs: 'files' })}
            className={buttonStyles({ size: 'sm', variant: 'secondary' })}
          >
            <Layers className="size-4" aria-hidden />
            Asistana kart çıkarttır
          </Link>
          <OutsideAiButton
            text="K1 konusundan 12 kart çıkar: tanımlar, formüller ve bu konudan çıkmış sınav sorularındaki fikirler."
            refs={{ kind: 'topic', id: action.topicId }}
            needs="files"
            size="sm"
            variant="ghost"
          />
        </span>
      );
    }
    return (
      <Button size="sm" variant="secondary" onClick={() => vm.setOnlyUnassigned(true)}>
        Konusuz soruları göster
      </Button>
    );
  };
  return (
    <Card>
      <CardHeader icon={Lightbulb} title="Öneriler" description="Eski sınavlar, hata defterin ve kartların birlikte okununca." />
      <ul className="divide-y divide-border border-t border-border">
        {vm.suggestions.map((suggestion) => (
          <li key={suggestion.key} className="flex flex-wrap items-start gap-3 px-4 py-4">
            <span
              className={cn(
                'mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg',
                suggestion.tone === 'warning' ? 'bg-warning-muted text-warning' : 'bg-primary-muted text-primary',
              )}
            >
              {suggestion.tone === 'warning' ? <TriangleAlert className="size-4" aria-hidden /> : <Lightbulb className="size-4" aria-hidden />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-fg">{suggestion.title}</p>
              <p className="mt-0.5 text-xs text-fg-muted">{suggestion.body}</p>
            </div>
            {act(suggestion)}
          </li>
        ))}
      </ul>
    </Card>
  );
}
