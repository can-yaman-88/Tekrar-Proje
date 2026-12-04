import type { FileTextStatus } from '@contracts/files.contract';
import type { IsoDate } from '@contracts/enums.contract';
import { formatBytes, siteName } from './attachment';
import { type AttachmentCategory, foldTr } from './category';

/** How a file came to the library. */
export type FileOrigin = 'upload' | 'checkin' | 'assistant_file' | 'assistant_doc' | 'automation' | 'lms' | 'mcp';

export const ORIGIN_LABEL: Record<FileOrigin, string> = {
  upload: 'Sen yükledin',
  checkin: 'Günlük değerlendirmeden',
  assistant_file: 'Sohbette yükledin, asistan dosyaladı',
  assistant_doc: 'Asistan hazırladı',
  automation: 'Not otomasyonu hazırladı',
  lms: 'Okuldan (Moodle) indirildi',
  mcp: 'Dış yapay zekâ (MCP) yükledi',
};

/** One file of the library, with where it sits and whether it has been read. */
export interface LibraryFile {
  id: string;
  kind: 'file' | 'link';
  title: string;
  url: string | null;
  storagePath: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: string;
  updatedAt: string;
  category: AttachmentCategory;
  /** The student said the PDF has no handwriting: the assistant reads its text layer, never scans it. */
  noHandwriting: boolean;
  starredAt: string | null;
  origin: FileOrigin;
  pageCount: number | null;
  courseId: string | null;
  courseName: string | null;
  courseColor: string | null;
  topicId: string | null;
  topicTitle: string | null;
  topicWeek: number | null;
  taskId: string | null;
  taskTitle: string | null;
  /** Fingerprint of the bytes once read; what the kept text is filed under. */
  contentSha256: string | null;
  textStatus: FileTextStatus;
  /** A MAS project's file (Dosyalar › Projeler): it has no course or topic. */
  projectId: string | null;
  projectTitle: string | null;
  projectColor: string | null;
  /** The project's page it sits on. */
  projectPageId: string | null;
  projectPageTitle: string | null;
}

/** Courses, their topics and the exams ahead: where a file can go, and the exam folders. */
export interface LibraryPlaces {
  courses: { id: string; name: string; code: string | null; color: string | null }[];
  topics: { id: string; courseId: string; title: string; week: number | null; position: number }[];
  exams: { id: string; courseId: string; title: string; date: IsoDate; topicIds: string[] }[];
  /** MAS projects and their pages: the library's project folders (empty on a database without them). */
  projects?: { id: string; title: string; color: string | null; status: 'active' | 'paused' | 'completed' }[];
  projectPages?: { id: string; projectId: string; title: string; position: number }[];
}

export type FileType = 'pdf' | 'image' | 'link';

export const FILE_TYPE_LABEL: Record<FileType, string> = { pdf: 'PDF', image: 'Görsel', link: 'Link' };

export function fileTypeOf(file: Pick<LibraryFile, 'kind' | 'mimeType'>): FileType {
  if (file.kind === 'link') return 'link';
  return file.mimeType === 'application/pdf' ? 'pdf' : 'image';
}

/** "PDF · 2,4 MB", "YouTube", "Görsel · 840 KB". */
export function describeFile(file: Pick<LibraryFile, 'kind' | 'mimeType' | 'sizeBytes' | 'url'>): string {
  if (file.kind === 'link') return file.url ? siteName(file.url) : FILE_TYPE_LABEL.link;
  const size = formatBytes(file.sizeBytes);
  const kind = FILE_TYPE_LABEL[fileTypeOf(file)];
  return size ? `${kind} · ${size}` : kind;
}

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

/**
 * Where the browser is. A folder is a scope: its list holds everything under
 * it — a course's list has its topics' files too, so "every exam of Fizik"
 * is one filter away.
 */
export type FolderRef =
  | { kind: 'root' }
  | { kind: 'course'; id: string }
  | { kind: 'topic'; id: string }
  | { kind: 'exam'; id: string }
  /** A MAS project's folder, and one of its pages. */
  | { kind: 'project'; id: string }
  | { kind: 'projectPage'; id: string }
  | { kind: 'general' }
  | { kind: 'starred' }
  | { kind: 'assistant' }
  /** The notes (entities/note): a kind of their own, listed apart from the files. */
  | { kind: 'notes' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "course:<id>" in the address → the folder; anything unknown is the root. */
export function parseFolder(param: string | null | undefined): FolderRef {
  const [kind = '', id = ''] = (param ?? '').split(':');
  if ((kind === 'course' || kind === 'topic' || kind === 'exam' || kind === 'project') && UUID.test(id)) return { kind, id };
  if (kind === 'ppage' && UUID.test(id)) return { kind: 'projectPage', id };
  if (kind === 'general' || kind === 'starred' || kind === 'assistant' || kind === 'notes') return { kind };
  return { kind: 'root' };
}

export function folderParam(folder: FolderRef): string | null {
  switch (folder.kind) {
    case 'root':
      return null;
    case 'course':
    case 'topic':
    case 'exam':
    case 'project':
      return `${folder.kind}:${folder.id}`;
    case 'projectPage':
      return `ppage:${folder.id}`;
    default:
      return folder.kind;
  }
}

/** The files a folder holds, all the way down. */
export function filesInFolder(files: readonly LibraryFile[], folder: FolderRef, places: LibraryPlaces): LibraryFile[] {
  switch (folder.kind) {
    case 'root':
      return [...files];
    case 'course':
      return files.filter((file) => file.courseId === folder.id);
    case 'topic':
      return files.filter((file) => file.topicId === folder.id);
    case 'exam': {
      const exam = places.exams.find((row) => row.id === folder.id);
      if (!exam) return [];
      const topics = new Set(exam.topicIds);
      // Its topics' files, and the course's own (past exams, the formula sheet).
      return files.filter(
        (file) => (file.topicId !== null && topics.has(file.topicId)) || (file.topicId === null && file.courseId === exam.courseId),
      );
    }
    case 'project':
      return files.filter((file) => file.projectId === folder.id);
    case 'projectPage':
      return files.filter((file) => file.projectPageId === folder.id);
    case 'general':
      return files.filter((file) => file.courseId === null && file.projectId === null);
    case 'starred':
      return files.filter((file) => file.starredAt !== null);
    case 'assistant':
      return files.filter((file) => file.origin === 'assistant_doc');
    case 'notes':
      return [];
  }
}

export interface FolderCrumb {
  label: string;
  folder: FolderRef;
}

/** "Dosyalar › Fizik II › Gauss Yasası". */
export function breadcrumbsOf(folder: FolderRef, places: LibraryPlaces): FolderCrumb[] {
  const root: FolderCrumb = { label: 'Dosyalar', folder: { kind: 'root' } };
  const projectCrumb = (projectId: string): FolderCrumb[] => {
    const project = places.projects?.find((row) => row.id === projectId);
    return project ? [{ label: project.title, folder: { kind: 'project', id: project.id } }] : [{ label: 'Proje', folder: { kind: 'project', id: projectId } }];
  };
  const courseCrumb = (courseId: string): FolderCrumb[] => {
    const course = places.courses.find((row) => row.id === courseId);
    return course ? [{ label: course.name, folder: { kind: 'course', id: course.id } }] : [];
  };
  switch (folder.kind) {
    case 'root':
      return [root];
    case 'course':
      return [root, ...courseCrumb(folder.id)];
    case 'topic': {
      const topic = places.topics.find((row) => row.id === folder.id);
      return topic ? [root, ...courseCrumb(topic.courseId), { label: topic.title, folder }] : [root, { label: 'Konu', folder }];
    }
    case 'exam': {
      const exam = places.exams.find((row) => row.id === folder.id);
      return exam ? [root, ...courseCrumb(exam.courseId), { label: exam.title, folder }] : [root, { label: 'Sınav', folder }];
    }
    case 'project':
      return [root, ...projectCrumb(folder.id)];
    case 'projectPage': {
      const page = places.projectPages?.find((row) => row.id === folder.id);
      return page ? [root, ...projectCrumb(page.projectId), { label: page.title, folder }] : [root, { label: 'Sayfa', folder }];
    }
    case 'general':
      return [root, { label: 'Genel', folder }];
    case 'starred':
      return [root, { label: 'Yıldızlı', folder }];
    case 'assistant':
      return [root, { label: 'Asistanın hazırladıkları', folder }];
    case 'notes':
      return [root, { label: 'Notlar', folder }];
  }
}

export interface CourseFolder {
  id: string;
  name: string;
  code: string | null;
  color: string | null;
  count: number;
  bytes: number;
}

/** Every course, with what it holds: an empty one is still a place to upload to. */
export function courseFolders(files: readonly LibraryFile[], places: LibraryPlaces): CourseFolder[] {
  return places.courses
    .map((course) => {
      const inside = files.filter((file) => file.courseId === course.id);
      return { ...course, count: inside.length, bytes: totalBytes(inside) };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr'));
}

export interface ProjectFolder {
  id: string;
  title: string;
  color: string | null;
  status: 'active' | 'paused' | 'completed';
  count: number;
  bytes: number;
}

/** Every MAS project still going (and any finished one that holds files), with what it holds. */
export function projectFolders(files: readonly LibraryFile[], places: LibraryPlaces): ProjectFolder[] {
  return (places.projects ?? [])
    .map((project) => {
      const inside = files.filter((file) => file.projectId === project.id);
      return { ...project, count: inside.length, bytes: totalBytes(inside) };
    })
    .filter((project) => project.status !== 'completed' || project.count > 0)
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'tr'));
}

export interface ProjectPageFolder {
  id: string;
  title: string;
  count: number;
}

/** A project's pages, in the project's order: each a folder, an empty one too (a place to upload to). */
export function projectPageFolders(files: readonly LibraryFile[], projectId: string, places: LibraryPlaces): ProjectPageFolder[] {
  return (places.projectPages ?? [])
    .filter((page) => page.projectId === projectId)
    .sort((a, b) => a.position - b.position)
    .map((page) => ({ id: page.id, title: page.title, count: files.filter((file) => file.projectPageId === page.id).length }));
}

export interface TopicFolder {
  id: string;
  title: string;
  week: number | null;
  count: number;
}

/** A course's topics that hold files, in syllabus order. */
export function topicFolders(files: readonly LibraryFile[], courseId: string, places: LibraryPlaces): TopicFolder[] {
  return places.topics
    .filter((topic) => topic.courseId === courseId)
    .map((topic) => ({ id: topic.id, title: topic.title, week: topic.week, position: topic.position, count: files.filter((file) => file.topicId === topic.id).length }))
    .filter((topic) => topic.count > 0)
    .sort((a, b) => (a.week ?? 99) - (b.week ?? 99) || a.position - b.position)
    .map(({ position: _position, ...topic }) => topic);
}

export interface ExamFolder {
  id: string;
  title: string;
  courseId: string;
  courseName: string;
  date: IsoDate;
  daysLeft: number;
  count: number;
  topicCount: number;
}

const dayNumber = (date: IsoDate): number => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86_400_000;

/** The exams of the coming weeks, each a folder of what to study from. */
export function examFolders(files: readonly LibraryFile[], places: LibraryPlaces, today: IsoDate, withinDays = 60): ExamFolder[] {
  return places.exams
    .map((exam) => ({ exam, daysLeft: dayNumber(exam.date) - dayNumber(today) }))
    .filter(({ daysLeft }) => daysLeft >= 0 && daysLeft <= withinDays)
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .map(({ exam, daysLeft }) => ({
      id: exam.id,
      title: exam.title,
      courseId: exam.courseId,
      courseName: places.courses.find((course) => course.id === exam.courseId)?.name ?? '',
      date: exam.date,
      daysLeft,
      count: filesInFolder(files, { kind: 'exam', id: exam.id }, places).length,
      topicCount: exam.topicIds.length,
    }));
}

// ---------------------------------------------------------------------------
// Filters and order
// ---------------------------------------------------------------------------

export interface LibraryFilter {
  type: FileType | 'all';
  category: AttachmentCategory | 'all';
  /** A course, 'none' for files of no course, 'all' for any. */
  courseId: string;
  starred: boolean;
}

export const NO_FILTER: LibraryFilter = { type: 'all', category: 'all', courseId: 'all', starred: false };

export const isFiltered = (filter: LibraryFilter): boolean =>
  filter.type !== 'all' || filter.category !== 'all' || filter.courseId !== 'all' || filter.starred;

export function filterFiles(files: readonly LibraryFile[], filter: LibraryFilter): LibraryFile[] {
  return files.filter(
    (file) =>
      (filter.type === 'all' || fileTypeOf(file) === filter.type) &&
      (filter.category === 'all' || file.category === filter.category) &&
      (filter.courseId === 'all' || (filter.courseId === 'none' ? file.courseId === null : file.courseId === filter.courseId)) &&
      (!filter.starred || file.starredAt !== null),
  );
}

export const LIBRARY_SORTS = ['newest', 'oldest', 'name', 'name_desc', 'largest', 'smallest', 'type', 'course'] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number];

export const SORT_LABEL: Record<LibrarySort, string> = {
  newest: 'Tarih: en yeni',
  oldest: 'Tarih: en eski',
  name: 'Ad: A → Z',
  name_desc: 'Ad: Z → A',
  largest: 'Boyut: en büyük',
  smallest: 'Boyut: en küçük',
  type: 'Türe göre',
  course: 'Derse göre',
};

export const isSort = (value: unknown): value is LibrarySort =>
  typeof value === 'string' && (LIBRARY_SORTS as readonly string[]).includes(value);

const TYPE_ORDER: Record<FileType, number> = { pdf: 0, image: 1, link: 2 };
const byName = (a: LibraryFile, b: LibraryFile): number => a.title.localeCompare(b.title, 'tr', { numeric: true, sensitivity: 'base' });
const byNewest = (a: LibraryFile, b: LibraryFile): number => b.createdAt.localeCompare(a.createdAt);

/** The list in the chosen order; ties fall back to the newest first. */
export function sortFiles(files: readonly LibraryFile[], sort: LibrarySort): LibraryFile[] {
  const list = [...files];
  switch (sort) {
    case 'newest':
      return list.sort(byNewest);
    case 'oldest':
      return list.sort((a, b) => -byNewest(a, b));
    case 'name':
      return list.sort((a, b) => byName(a, b) || byNewest(a, b));
    case 'name_desc':
      return list.sort((a, b) => byName(b, a) || byNewest(a, b));
    case 'largest':
      // A link has no size: it goes last either way.
      return list.sort((a, b) => (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1) || byNewest(a, b));
    case 'smallest':
      return list.sort((a, b) => (a.sizeBytes ?? Number.MAX_SAFE_INTEGER) - (b.sizeBytes ?? Number.MAX_SAFE_INTEGER) || byNewest(a, b));
    case 'type':
      return list.sort((a, b) => TYPE_ORDER[fileTypeOf(a)] - TYPE_ORDER[fileTypeOf(b)] || byNewest(a, b));
    case 'course':
      return list.sort(
        (a, b) =>
          Number(a.courseName === null) - Number(b.courseName === null) ||
          (a.courseName ?? '').localeCompare(b.courseName ?? '', 'tr') ||
          (a.topicWeek ?? 99) - (b.topicWeek ?? 99) ||
          byNewest(a, b),
      );
  }
}

/** Every word in the file's name, place or task (accents and case folded): the instant, local search. */
export function matchesQuery(file: LibraryFile, query: string): boolean {
  const words = foldTr(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = foldTr([file.title, file.courseName, file.topicTitle, file.taskTitle, file.url].filter(Boolean).join(' '));
  return words.every((word) => haystack.includes(word));
}

export const totalBytes = (files: readonly Pick<LibraryFile, 'sizeBytes'>[]): number =>
  files.reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0);

// ---------------------------------------------------------------------------
// How the assistant reads a file
// ---------------------------------------------------------------------------

export type ReadingTone = 'neutral' | 'success' | 'warning' | 'primary';

export interface ReadingState {
  label: string;
  /** One sentence for the tooltip and the preview. */
  hint: string;
  tone: ReadingTone;
  /** Scanning it now would help: handwriting not read yet, or a scan without text. */
  canScan: boolean;
}

/**
 * What the assistant gets from this file, in the student's words — and
 * whether a scan is still to be paid for.
 */
export function readingOf(file: Pick<LibraryFile, 'kind' | 'mimeType' | 'noHandwriting' | 'textStatus'>): ReadingState | null {
  const type = fileTypeOf(file);
  if (type === 'link') return null;
  if (file.textStatus === 'ocr') {
    return { label: 'Tarandı', hint: 'El yazısı dahil okundu; asistan bu metni kullanır, tekrar taranmaz.', tone: 'success', canScan: false };
  }
  if (type === 'image') {
    return {
      label: 'Taranacak',
      hint: 'Asistana ilk verildiğinde bir kez taranır; sonra metni kullanılır.',
      tone: 'warning',
      canScan: true,
    };
  }
  if (file.noHandwriting && file.textStatus !== 'empty') {
    return { label: 'Yalnızca metin', hint: 'El yazısı yok: asistan basılı metnini okur, taramaya para ödenmez.', tone: 'primary', canScan: false };
  }
  if (file.textStatus === 'empty') {
    return {
      label: 'Taranmış PDF',
      hint: 'Basılı metni yok; okunabilmesi için bir kez taranması gerekir.',
      tone: 'warning',
      canScan: true,
    };
  }
  return {
    label: 'El yazısı taranacak',
    hint: 'Asistana ilk verildiğinde el yazısı için bir kez taranır. El yazısı yoksa “El yazısı yok” olarak işaretle.',
    tone: 'warning',
    canScan: true,
  };
}
