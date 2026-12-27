import { TopicRow } from '@entities/topic';
import { CourseDialog } from '@features/course-add';
import { ExamForm } from '@features/exam-edit';
import { SyllabusFindingsCallout } from '@features/syllabus-review';
import { SyllabusUploadButton } from '@features/syllabus-upload';
import { TaskAddDialog } from '@features/task-add';
import { TopicAddDialog, TopicEditDialog } from '@features/topic-add';
import { OutsideAiButton } from '@entities/outside-ai';
import { assistantAskPath, examPath, filesPath, paths, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Badge, Button, buttonStyles, Card, CardBody, CardHeader, EmptyState, ErrorState, IconButton, Page, Skeleton } from '@shared/ui';
import { Archive, ArchiveRestore, ArrowLeft, CalendarClock, Clock, FolderOpen, ListChecks, PencilLine, Plus, Sparkles, Trash2, TriangleAlert, X } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { useCourseDetailPage } from '../model/useCourseDetailPage';

/**
 * A course on its own: the syllabus as topics, week by week, each with how it
 * stands; the exams, added and dated by hand when the syllabus did not; and
 * where the study time went.
 */
export function CourseDetailPage() {
  const { courseId = '' } = useParams();
  const vm = useCourseDetailPage(courseId);

  if (vm.error) {
    return (
      <Page title="Ders">
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      </Page>
    );
  }
  if (vm.isLoading || !vm.view) {
    return (
      <Page title="Ders">
        <div className="space-y-4" aria-busy>
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </Page>
    );
  }
  const view = vm.view;
  const editor = vm.topicEditor;

  return (
    <Page
      title={view.title}
      description={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="inline-block size-2.5 rounded-full" style={{ backgroundColor: view.accent }} aria-hidden />
          {view.code ? <span className="font-medium text-fg">{view.code}</span> : null}
          {view.isArchived ? <Badge tone="neutral">Arşivli</Badge> : null}
          <span>{view.weekLabel}</span>
        </span>
      }
      width="wide"
      actions={
        <>
          <Link to={paths.courses} className={buttonStyles({ variant: 'ghost', size: 'sm' })}>
            <ArrowLeft className="size-4" aria-hidden />
            Dersler
          </Link>
          <Link to={filesPath(`course:${courseId}`)} className={buttonStyles({ variant: 'ghost', size: 'sm' })}>
            <FolderOpen className="size-4" aria-hidden />
            Dosyalar
          </Link>
          <Link
            to={assistantAskPath(`${view.title} dersinde nasılım? Sınavlara yetişmek için ne yapmalıyım?`, { kind: 'course', id: courseId })}
            className={buttonStyles({ variant: 'secondary', size: 'sm' })}
          >
            <Sparkles className="size-4" aria-hidden />
            Asistana sor
          </Link>
          <OutsideAiButton text={`${view.title} dersinde nasılım? Sınavlara yetişmek için ne yapmalıyım?`} refs={{ kind: 'course', id: courseId }} size="sm" />
          <Button size="sm" variant="ghost" icon={PencilLine} onClick={() => vm.onOpenDialog('course')}>
            Dersi düzenle
          </Button>
          <Button size="sm" icon={Plus} onClick={() => vm.onOpenDialog('task')}>
            Görev ekle
          </Button>
        </>
      }
    >
      <SyllabusFindingsCallout courseId={courseId} className="mb-6" />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {view.stats.map((stat) => (
          <div key={stat.label} className="rounded-xl border border-border bg-surface px-4 py-3 shadow-soft">
            <p className="text-xs font-medium text-fg-muted">{stat.label}</p>
            <p className="mt-0.5 text-2xl font-semibold tracking-tight text-fg tabular-nums">{stat.value}</p>
            {stat.hint ? <p className="text-xs text-fg-subtle">{stat.hint}</p> : null}
          </div>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-5">
          {view.weakTopics.length > 0 ? (
            <Card className="border-danger/30">
              <CardHeader icon={TriangleAlert} title="Zayıf konular" description="Kolaylığı düşen ya da takıldığın konular; plan bunlara öncelik verir." />
              <CardBody className="space-y-1.5">
                {view.weakTopics.map((topic) => (
                  <TopicRow key={topic.id} model={topic} to={topicPath(topic.id)} />
                ))}
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              icon={ListChecks}
              title="Konular"
              description={`İzlence sırasıyla${view.outOfCycleCount > 0 ? ` · ${view.outOfCycleCount} konu döngü dışında` : ''}. Döngü dışı konular plana ve tekrarlara girmez.`}
              actions={
                editor.isEditing ? (
                  <IconButton icon={X} label="Düzenlemeyi bitir" size="sm" onClick={editor.onStop} />
                ) : (
                  <>
                    {view.weeks.length > 0 ? (
                      <Button size="sm" variant="ghost" icon={PencilLine} onClick={editor.onStart}>
                        Düzenle
                      </Button>
                    ) : null}
                    <Button size="sm" variant="secondary" icon={Plus} onClick={() => vm.onOpenDialog('topics')}>
                      Konu ekle
                    </Button>
                  </>
                )
              }
            />
            {editor.isEditing ? (
              <div className="mx-5 mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-primary-muted/60 px-3 py-2 text-sm">
                <span className="flex-1 text-fg">{editor.selected.size} konu seçili. Dersin tanıtımı gibi çalışılacak bir şeyi olmayanları döngüden çıkar.</span>
                <Button size="sm" variant="secondary" disabled={editor.only === null} onClick={() => vm.onOpenDialog('topic')}>
                  Adı ve haftası
                </Button>
                <Button size="sm" variant="secondary" disabled={editor.selectedIn === 0} loading={editor.isSaving} onClick={() => editor.onApply(false)}>
                  Döngüden çıkar ({editor.selectedIn})
                </Button>
                <Button size="sm" disabled={editor.selectedOut === 0} loading={editor.isSaving} onClick={() => editor.onApply(true)}>
                  Döngüye al ({editor.selectedOut})
                </Button>
                <Button size="sm" variant="danger-soft" icon={Trash2} disabled={editor.selected.size === 0} loading={editor.isRemoving} onClick={() => void editor.onRemove()}>
                  Sil
                </Button>
              </div>
            ) : null}
            <CardBody className="space-y-4">
              {view.weeks.length === 0 ? (
                <>
                  <EmptyState
                    icon={ListChecks}
                    title="Konu yok"
                    message={
                      vm.generalStudy.on
                        ? 'Bu ders konusuz planlanıyor: her haftaya bir genel çalışma konur. Konu eklersen plan konulara geçer.'
                        : 'İzlencedeki haftalık listeyi yapıştırabilirsin. Konu girmek istemezsen plan derse haftada bir genel çalışma koyar.'
                    }
                    className="py-6"
                    action={{ label: 'Konu ekle', onClick: () => vm.onOpenDialog('topics') }}
                    secondaryAction={{ label: vm.generalStudy.on ? 'Konusuz planlamayı kapat' : 'Konusuz planla', onClick: vm.generalStudy.onToggle }}
                  />
                  <div className="flex flex-wrap justify-center gap-2 text-center">
                    <SyllabusUploadButton courseId={courseId} courseName={view.title} variant="ghost" />
                  </div>
                </>
              ) : (
                view.weeks.map(([week, rows]) => (
                  <section key={week ?? 'none'}>
                    <h3 className="mb-1.5 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase">{week === null ? 'Haftası belirsiz' : `${week}. hafta`}</h3>
                    <div className="space-y-1.5">
                      {rows.map((topic) => (
                        <TopicRow
                          key={topic.id}
                          model={topic}
                          to={editor.isEditing ? undefined : topicPath(topic.id)}
                          onToggleAdvanced={editor.isEditing ? undefined : vm.onToggleAdvanced}
                          toggleDisabled={vm.isTogglingAdvanced}
                          selection={editor.isEditing ? { selected: editor.selected.has(topic.id), onToggle: editor.onToggle } : undefined}
                        />
                      ))}
                    </div>
                  </section>
                ))
              )}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader
              icon={CalendarClock}
              title="Sınavlar"
              description="Kapsamı seçilmemiş sınav için plan kurulmaz."
              actions={
                <Button size="sm" variant={vm.showExamForm ? 'ghost' : 'secondary'} icon={vm.showExamForm ? X : Plus} onClick={vm.toggleExamForm}>
                  {vm.showExamForm ? 'Kapat' : 'Ekle'}
                </Button>
              }
            />
            <CardBody className="space-y-2">
              {vm.showExamForm ? <ExamForm editor={vm.examEditor} /> : null}
              {view.exams.length === 0 && !vm.showExamForm ? <p className="text-sm text-fg-muted">Bu derste sınav yok. “Ekle” ile yazabilirsin.</p> : null}
              <ul className="space-y-2">
                {view.exams.map((exam) => (
                  <li
                    key={exam.id}
                    className={cn('group rounded-xl border px-3 py-2.5', exam.isPast ? 'border-border opacity-70' : exam.soon ? 'border-warning/40 bg-warning-muted/30' : 'border-border')}
                  >
                    <div className="flex items-start gap-2">
                      <Link to={examPath(exam.id)} className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-fg hover:text-primary">{exam.title}</p>
                        <p className="text-xs text-fg-muted">
                          {exam.kindLabel} · {exam.dateLabel} · {exam.countdown}
                        </p>
                      </Link>
                      <Badge tone={exam.hasTopics ? 'neutral' : 'warning'}>{exam.topicsLabel}</Badge>
                      <IconButton
                        icon={Trash2}
                        size="sm"
                        label={`${exam.title} sınavını sil`}
                        className="opacity-50 group-hover:opacity-100"
                        disabled={vm.examEditor.isRemoving}
                        onClick={() => void vm.onRemoveExam(exam.id, exam.title)}
                      />
                    </div>
                    {!exam.isPast ? (
                      <label className="mt-2 flex items-center gap-2 text-xs text-fg-muted">
                        Tarih
                        <input
                          type="date"
                          defaultValue={exam.date}
                          disabled={vm.examEditor.isMoving}
                          onBlur={(event) => {
                            if (event.target.value && event.target.value !== exam.date) vm.examEditor.onMove(exam.id, event.target.value);
                          }}
                          className="h-7 rounded-md border border-border bg-surface px-1.5 text-xs text-fg"
                        />
                      </label>
                    ) : null}
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>

          {view.study ? (
            <Card>
              <CardHeader icon={Clock} title="Çalışma süresi" description="Görev zamanlayıcısı ve Focus Timer birlikte." />
              <CardBody>
                {view.study.isLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : !view.study.hasAny ? (
                  <p className="text-sm text-fg-muted">Bu derste henüz ölçülen süre yok.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {view.study.rows.map((row) => (
                      <li key={row.key}>
                        <div className="flex items-baseline justify-between gap-2 text-sm">
                          {row.topicId ? (
                            <Link to={topicPath(row.topicId)} className="min-w-0 truncate text-fg hover:text-primary">
                              {row.title}
                            </Link>
                          ) : (
                            <span className="min-w-0 truncate text-fg-muted">{row.title}</span>
                          )}
                          <span className="shrink-0 font-medium text-fg tabular-nums">{row.minutesLabel}</span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-muted">
                          <div className="h-full rounded-full" style={{ width: `${Math.round(row.ratio * 100)}%`, backgroundColor: view.accent }} />
                        </div>
                        <p className="mt-0.5 text-[11px] text-fg-subtle">{row.meta}</p>
                      </li>
                    ))}
                    {view.study.hiddenCount > 0 ? <li className="text-xs text-fg-subtle">… {view.study.hiddenCount} konu daha</li> : null}
                  </ul>
                )}
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardBody className="flex items-center justify-between gap-3 pt-5">
              <p className="text-xs text-fg-muted">
                {view.isArchived
                  ? 'Bu ders arşivde: verileri durur ama planlayıcıya ve aktif listelere girmez.'
                  : 'Arşivlenen dersin verileri silinmez, yalnızca haftalık plandan ve aktif listelerden çıkar.'}
              </p>
              <Button
                size="sm"
                variant="secondary"
                icon={view.isArchived ? ArchiveRestore : Archive}
                loading={vm.isArchiving}
                onClick={vm.onToggleArchive}
              >
                {view.isArchived ? 'Geri getir' : 'Arşivle'}
              </Button>
            </CardBody>
          </Card>

          <Card className="border-danger/25">
            <CardBody className="flex items-center justify-between gap-3 pt-5">
              <p className="text-xs text-fg-muted">Dersi silmek konularını, sınavlarını ve görevlerini de siler.</p>
              <Button size="sm" variant="danger-soft" icon={Trash2} loading={vm.isDeleting} onClick={() => void vm.onDelete()}>
                Dersi sil
              </Button>
            </CardBody>
          </Card>
        </div>
      </div>

      <TopicAddDialog open={vm.dialog === 'topics'} onClose={vm.onCloseDialog} courseId={courseId} courseName={view.title} />
      {vm.dialog === 'topic' && editor.only ? <TopicEditDialog key={editor.only.id} courseId={courseId} topic={editor.only} onClose={vm.onCloseDialog} /> : null}
      {vm.dialog === 'course' && vm.course ? <CourseDialog course={vm.course} onClose={vm.onCloseDialog} /> : null}
      {vm.dialog === 'task' ? <TaskAddDialog courseId={courseId} onClose={vm.onCloseDialog} /> : null}
    </Page>
  );
}
