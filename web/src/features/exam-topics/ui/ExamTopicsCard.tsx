import { topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Badge, Button, Card, CardBody, CardHeader, Skeleton, TextField } from '@shared/ui';
import { BookCheck, CheckSquare, MinusSquare, PencilLine, Square } from 'lucide-react';
import { Link } from 'react-router';
import { useExamTopicsEditor, type ExamTopicsEditor } from '../model/useExamTopicsEditor';

export interface ExamTopicsCardProps {
  examId: string;
  courseId: string;
}

export function ExamTopicsCard({ examId, courseId }: ExamTopicsCardProps) {
  const editor = useExamTopicsEditor(examId, courseId);

  if (editor.isLoading) {
    return (
      <Card>
        <CardHeader icon={BookCheck} title="Kapsadığı konular" />
        <CardBody className="space-y-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-3/4" />
        </CardBody>
      </Card>
    );
  }

  if (editor.error) {
    return (
      <Card>
        <CardHeader icon={BookCheck} title="Kapsadığı konular" />
        <CardBody className="flex items-center justify-between gap-3">
          <p className="text-sm text-danger">{editor.error.message}</p>
          <Button size="sm" variant="secondary" onClick={editor.retry}>
            Tekrar dene
          </Button>
        </CardBody>
      </Card>
    );
  }

  if (!editor.hasCourseTopics) {
    return (
      <Card>
        <CardHeader icon={BookCheck} title="Kapsadığı konular" />
        <CardBody>
          <p className="text-sm text-fg-muted">
            Bu derste henüz konu yok. İzlenceyi yükleyince sınavın kapsadığı konuları buradan seçebilirsin.
          </p>
        </CardBody>
      </Card>
    );
  }

  if (!editor.isEditing) {
    return (
      <Card>
        <CardHeader
          icon={BookCheck}
          title="Kapsadığı konular"
          description={
            editor.linkedCount > 0
              ? [`${editor.linkedCount} konu`, editor.summary.weeks].filter(Boolean).join(' · ')
              : undefined
          }
          actions={
            editor.linkedCount > 0 ? (
              <Button size="sm" variant="secondary" icon={PencilLine} onClick={editor.onStart}>
                Düzenle
              </Button>
            ) : null
          }
        />
        <CardBody className="space-y-3">
          {editor.linkedCount === 0 ? (
            <div className="space-y-3">
              <p className="text-sm text-fg-muted">
                Bu sınava henüz konu bağlanmadı. Sınavda hangi konuların çıkacağını seç: hazırlık durumu, sınav planı
                ve haftalık plandaki sınav önceliği bu listeden çıkar.
              </p>
              <Button variant="secondary" onClick={editor.onStart}>Konuları seç</Button>
            </div>
          ) : (
            <div className="space-y-2">
              <ul className="grid gap-1 sm:grid-cols-2">
                {editor.summary.titles.map((title) => (
                  <li key={title} className="truncate text-sm text-fg">
                    · {title}
                  </li>
                ))}
              </ul>
              {editor.summary.hiddenCount > 0 ? (
                <p className="text-xs text-fg-muted">+{editor.summary.hiddenCount} konu daha</p>
              ) : null}
            </div>
          )}
        </CardBody>
      </Card>
    );
  }

  return <ExamTopicsEditorBody editor={editor} />;
}

function ExamTopicsEditorBody({ editor }: { editor: ExamTopicsEditor }) {
  return (
    <Card>
      <CardHeader
        icon={BookCheck}
        title="Kapsadığı konular"
        description="Hafta başlığına tıklamak o haftanın bütün konularını seçer ya da bırakır."
      />
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={editor.onSelectAll}>
            Tümünü seç
          </Button>
          <Button size="sm" variant="secondary" onClick={editor.onClear}>
            Temizle
          </Button>
        </div>

        <div className="rounded-xl border border-border bg-surface-muted/40 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-28">
              <TextField
                label="İlk hafta"
                inputMode="numeric"
                maxLength={2}
                placeholder="1"
                value={editor.weekRange.fromWeek}
                onChange={(event) => editor.weekRange.onFromWeek(event.target.value)}
              />
            </div>
            <div className="w-28">
              <TextField
                label="Son hafta"
                inputMode="numeric"
                maxLength={2}
                placeholder="5"
                value={editor.weekRange.untilWeek}
                onChange={(event) => editor.weekRange.onUntilWeek(event.target.value)}
              />
            </div>
            <Button size="md" variant="secondary" onClick={editor.weekRange.onApplyRange}>
              Hafta aralığını seç
            </Button>
          </div>
          {editor.weekRange.error ? (
            <p className="mt-2 text-xs text-danger">{editor.weekRange.error}</p>
          ) : (
            <p className="mt-2 text-xs text-fg-muted">
              Boş uç dersin başına ya da sonuna uzanır (örn. son hafta 5 = 1–5. haftalar).
            </p>
          )}
        </div>

        <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
          {editor.groups.map((group) => {
            const ids = group.topics.map((topic) => topic.id);
            const state = editor.weekState(ids);
            const WeekIcon = state === 'all' ? CheckSquare : state === 'some' ? MinusSquare : Square;
            return (
              <div key={group.key} className="rounded-xl border border-border bg-surface p-3">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={state === 'all' ? true : state === 'some' ? 'mixed' : false}
                  aria-label={`${group.label}: bütün konular`}
                  onClick={() => editor.onToggleWeek(ids)}
                  className="flex w-full items-center gap-3 text-left text-sm font-semibold text-fg hover:text-primary"
                >
                  <WeekIcon
                    className={cn('size-4.5 shrink-0', state === 'none' ? 'text-fg-muted' : 'text-primary')}
                    aria-hidden
                  />
                  <span>{group.label}</span>
                </button>
                <ul className="mt-2 space-y-1 pl-6">
                  {group.topics.map((topic) => {
                    const checked = editor.isSelected(topic.id);
                    const TopicIcon = checked ? CheckSquare : Square;
                    return (
                      <li key={topic.id} className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          aria-label={`${topic.title}${topic.inStudyCycle ? '' : ' (döngü dışı)'}`}
                          onClick={() => editor.onToggle(topic.id)}
                          className="flex min-w-0 flex-1 items-center gap-3 py-1 text-left text-sm hover:text-primary"
                        >
                          <TopicIcon
                            className={cn('size-4 shrink-0', checked ? 'text-primary' : 'text-fg-muted')}
                            aria-hidden
                          />
                          <span className={cn('truncate', topic.inStudyCycle ? 'text-fg' : 'text-fg-muted')}>
                            {topic.title}
                          </span>
                        </button>
                        <div className="flex shrink-0 items-center gap-2">
                          {topic.inStudyCycle ? null : <Badge tone="neutral">döngü dışı</Badge>}
                          <Link
                            to={topicPath(topic.id)}
                            className="text-xs text-fg-muted hover:text-primary"
                            title="Konu detayına git"
                          >
                            Konu ›
                          </Link>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button variant="secondary" loading={editor.isSaving} onClick={editor.onSave}>
            {editor.selectedCount === 0 ? 'Kaydet (konusuz)' : `Kaydet (${editor.selectedCount} konu)`}
          </Button>
          <Button variant="ghost" disabled={editor.isSaving} onClick={editor.onCancel}>
            Vazgeç
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

