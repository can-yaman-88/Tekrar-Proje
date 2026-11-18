import type { IsoDate } from '@contracts/enums.contract';
import {
  type CourseFolder,
  describeFile,
  type ExamFolder,
  FileGlyph,
  formatBytes,
  type FolderRef,
  type LibraryFile,
  type ProjectFolder,
  type ProjectPageFolder,
  type TopicFolder,
} from '@entities/attachment';
import { projectInk } from '@entities/mas';
import { courseAccent } from '@entities/course';
import { filePath, projectPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { ClipboardCheck, FileText, Folder, FolderKanban, FolderOpen, Sparkles, Star, StickyNote } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { addedLabel, placeOf } from '../model/format';

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[13px] font-semibold tracking-wide text-fg-muted uppercase">{title}</h2>
        {hint ? <p className="hidden text-xs text-fg-subtle sm:block">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Tile({
  icon,
  title,
  meta,
  onClick,
  accent,
  tone = 'neutral',
}: {
  icon: ReactNode;
  title: string;
  meta: string;
  onClick: () => void;
  accent?: string;
  tone?: 'neutral' | 'warning';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex min-w-0 items-center gap-3 rounded-xl border bg-surface px-3.5 py-3 text-left shadow-soft transition-colors hover:border-border-strong hover:bg-surface-hover/60',
        tone === 'warning' ? 'border-warning/30' : 'border-border',
      )}
      style={accent ? { borderLeftColor: accent, borderLeftWidth: 3 } : undefined}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-fg">{title}</span>
        <span className="block truncate text-xs text-fg-muted">{meta}</span>
      </span>
    </button>
  );
}

/** The newest files, as a strip of cards: what was just added is where the eye goes first. */
export function RecentStrip({
  files,
  today,
  thumbnailOf,
}: {
  files: readonly LibraryFile[];
  today: IsoDate;
  thumbnailOf: (file: LibraryFile) => string | null;
}) {
  if (files.length === 0) return null;
  return (
    <Section title="Son eklenenler">
      <ul className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2">
        {files.map((file) => (
          <li key={file.id} className="w-44 shrink-0 snap-start">
            <Link
              to={filePath(file.id)}
              className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-border bg-surface text-left shadow-soft transition-colors hover:border-border-strong"
            >
              <span className="flex h-20 items-center justify-center overflow-hidden bg-surface-muted">
                <FileGlyph file={file} previewUri={thumbnailOf(file)} size="lg" className={thumbnailOf(file) ? 'rounded-none border-0' : 'bg-transparent'} />
              </span>
              <span className="flex flex-col gap-0.5 p-2.5">
                <span className="line-clamp-2 text-[13px] font-medium text-fg">{file.title}</span>
                <span className="truncate text-[11px] text-fg-muted">{placeOf(file)}</span>
                <span className="truncate text-[11px] text-fg-subtle">
                  {describeFile(file)} · {addedLabel(file.createdAt, today)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const daysLabel = (days: number) => (days === 0 ? 'bugün' : days === 1 ? 'yarın' : `${days} gün kaldı`);

/** The exams ahead, each a folder of what its topics and its course hold. */
export function ExamFolders({ exams, onOpen }: { exams: readonly ExamFolder[]; onOpen: (folder: FolderRef) => void }) {
  if (exams.length === 0) return null;
  return (
    <Section title="Yaklaşan sınavlar" hint="Sınavın konularındaki ve dersin genelindeki her şey, tek klasörde">
      <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        {exams.map((exam) => (
          <Tile
            key={exam.id}
            tone={exam.daysLeft <= 7 ? 'warning' : 'neutral'}
            icon={
              <span className={cn('inline-flex size-10 shrink-0 items-center justify-center rounded-lg', exam.daysLeft <= 7 ? 'bg-warning-muted text-warning' : 'bg-primary-muted text-primary')}>
                <ClipboardCheck className="size-5" aria-hidden />
              </span>
            }
            title={`${exam.courseName} · ${exam.title}`}
            meta={`${daysLabel(exam.daysLeft)} · ${exam.count} dosya${exam.topicCount === 0 ? ' · konuları seçilmemiş' : ''}`}
            onClick={() => onOpen({ kind: 'exam', id: exam.id })}
          />
        ))}
      </div>
    </Section>
  );
}

/** One folder per course, then the folders the library makes by itself. */
export function CourseFolders({
  courses,
  starredCount,
  assistantCount,
  generalCount,
  notesCount = 0,
  onOpen,
}: {
  courses: readonly CourseFolder[];
  starredCount: number;
  assistantCount: number;
  generalCount: number;
  /** Notes: a folder of their own kind, beside the files'. */
  notesCount?: number;
  onOpen: (folder: FolderRef) => void;
}) {
  return (
    <Section title="Klasörler">
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {courses.map((course) => {
          const accent = courseAccent({ id: course.id, name: course.name, code: course.code, colorHex: course.color });
          return (
            <Tile
              key={course.id}
              accent={accent}
              icon={
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: `${accent}1f`, color: accent }}>
                  {course.count > 0 ? <FolderOpen className="size-5" aria-hidden /> : <Folder className="size-5" aria-hidden />}
                </span>
              }
              title={course.name}
              meta={course.count > 0 ? `${course.count} dosya · ${formatBytes(course.bytes) || '0 KB'}` : 'Boş — yükleyebilirsin'}
              onClick={() => onOpen({ kind: 'course', id: course.id })}
            />
          );
        })}
        {notesCount > 0 ? (
          <Tile
            icon={
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-warning-muted text-warning">
                <StickyNote className="size-5" aria-hidden />
              </span>
            }
            title="Notlar"
            meta={`${notesCount} not · cevaplar ve kendi notların`}
            onClick={() => onOpen({ kind: 'notes' })}
          />
        ) : null}
        {starredCount > 0 ? (
          <Tile
            icon={
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-warning-muted text-warning">
                <Star className="size-5" aria-hidden />
              </span>
            }
            title="Yıldızlı"
            meta={`${starredCount} dosya`}
            onClick={() => onOpen({ kind: 'starred' })}
          />
        ) : null}
        {assistantCount > 0 ? (
          <Tile
            icon={
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-primary">
                <Sparkles className="size-5" aria-hidden />
              </span>
            }
            title="Asistanın hazırladıkları"
            meta={`${assistantCount} belge`}
            onClick={() => onOpen({ kind: 'assistant' })}
          />
        ) : null}
        {generalCount > 0 ? (
          <Tile
            icon={
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
                <Folder className="size-5" aria-hidden />
              </span>
            }
            title="Genel"
            meta={`${generalCount} dosya · bir derse bağlı değil`}
            onClick={() => onOpen({ kind: 'general' })}
          />
        ) : null}
      </div>
    </Section>
  );
}

/** A course's (or an exam's) topics that hold files. */
export function TopicFolders({ topics, onOpen }: { topics: readonly TopicFolder[]; onOpen: (folder: FolderRef) => void }) {
  if (topics.length === 0) return null;
  return (
    <Section title="Konular">
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {topics.map((topic) => (
          <Tile
            key={topic.id}
            icon={
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
                <Folder className="size-5" aria-hidden />
              </span>
            }
            title={topic.title}
            meta={`${topic.week === null ? '' : `${topic.week}. hafta · `}${topic.count} dosya`}
            onClick={() => onOpen({ kind: 'topic', id: topic.id })}
          />
        ))}
      </div>
    </Section>
  );
}

/** Projeler: one folder per MAS project, apart from the courses — the study side never lists these files. */
export function ProjectFolders({ projects, onOpen }: { projects: readonly ProjectFolder[]; onOpen: (folder: FolderRef) => void }) {
  if (projects.length === 0) return null;
  return (
    <Section title="Projeler" hint="MAS projelerinin dosyaları; ders asistanı bunları görmez">
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {projects.map((project) => {
          const ink = projectInk(project.color);
          return (
            <Tile
              key={project.id}
              accent={ink}
              icon={
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: `color-mix(in oklab, ${ink} 14%, transparent)`, color: ink }}>
                  <FolderKanban className="size-5" aria-hidden />
                </span>
              }
              title={project.title}
              meta={project.count > 0 ? `${project.count} dosya · ${formatBytes(project.bytes) || '0 KB'}` : 'Boş — yükleyebilirsin'}
              onClick={() => onOpen({ kind: 'project', id: project.id })}
            />
          );
        })}
      </div>
    </Section>
  );
}

/** A project's pages, each a folder — and the way to the project's own room. */
export function ProjectPageFolders({
  projectId,
  pages,
  onOpen,
}: {
  projectId: string;
  pages: readonly ProjectPageFolder[];
  onOpen: (folder: FolderRef) => void;
}) {
  return (
    <Section title="Sayfalar">
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {pages.map((page) => (
          <Tile
            key={page.id}
            icon={
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
                <FileText className="size-5" aria-hidden />
              </span>
            }
            title={page.title}
            meta={`${page.count} dosya`}
            onClick={() => onOpen({ kind: 'projectPage', id: page.id })}
          />
        ))}
        <Link
          to={projectPath(projectId)}
          className="flex min-w-0 items-center gap-3 rounded-xl border border-dashed border-border-strong px-3.5 py-3 text-sm text-fg-muted transition-colors hover:border-primary hover:text-primary"
        >
          <FolderKanban className="size-5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Projenin odasına git</span>
            <span className="block truncate text-xs">Bağlam çapası, hedef, havuz, karalama defteri</span>
          </span>
        </Link>
      </div>
    </Section>
  );
}
