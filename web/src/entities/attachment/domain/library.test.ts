import { describe, expect, it } from 'vitest';
import { foldTr, guessCategory } from './category';
import {
  breadcrumbsOf,
  courseFolders,
  examFolders,
  filesInFolder,
  filterFiles,
  folderParam,
  type LibraryFile,
  type LibraryPlaces,
  matchesQuery,
  NO_FILTER,
  parseFolder,
  readingOf,
  sortFiles,
  topicFolders,
  projectFolders,
  projectPageFolders,
} from './library';

const FIZIK = '11111111-1111-4111-8111-111111111111';
const KIMYA = '22222222-2222-4222-8222-222222222222';
const GAUSS = '33333333-3333-4333-8333-333333333333';
const KAPASITOR = '44444444-4444-4444-8444-444444444444';
const MOL = '55555555-5555-4555-8555-555555555555';
const VIZE = '66666666-6666-4666-8666-666666666666';

const places: LibraryPlaces = {
  courses: [
    { id: FIZIK, name: 'Fizik II', code: 'PHYS 102', color: null },
    { id: KIMYA, name: 'Kimya', code: null, color: '#ff0000' },
  ],
  topics: [
    { id: KAPASITOR, courseId: FIZIK, title: 'Kapasitörler', week: 2, position: 0 },
    { id: GAUSS, courseId: FIZIK, title: 'Gauss Yasası', week: 1, position: 0 },
    { id: MOL, courseId: KIMYA, title: 'Mol', week: 1, position: 0 },
  ],
  exams: [{ id: VIZE, courseId: FIZIK, title: 'Fizik vize', date: '2026-10-25', topicIds: [GAUSS] }],
};

let next = 0;
function file(overrides: Partial<LibraryFile>): LibraryFile {
  next += 1;
  return {
    projectId: null,
    projectTitle: null,
    projectColor: null,
    projectPageId: null,
    projectPageTitle: null,
    id: `f${next}`,
    kind: 'file',
    title: `Dosya ${next}`,
    url: null,
    storagePath: `u/f${next}.pdf`,
    mimeType: 'application/pdf',
    sizeBytes: 1000,
    createdAt: `2026-10-${String(next).padStart(2, '0')}T10:00:00Z`,
    updatedAt: `2026-10-${String(next).padStart(2, '0')}T10:00:00Z`,
    category: 'other',
    noHandwriting: false,
    starredAt: null,
    origin: 'upload',
    pageCount: null,
    courseId: null,
    courseName: null,
    courseColor: null,
    topicId: null,
    topicTitle: null,
    topicWeek: null,
    taskId: null,
    taskTitle: null,
    contentSha256: null,
    textStatus: 'none',
    ...overrides,
  };
}

const gaussNotes = file({ title: 'Gauss slaytları', courseId: FIZIK, courseName: 'Fizik II', topicId: GAUSS, topicTitle: 'Gauss Yasası', topicWeek: 1, category: 'lecture', sizeBytes: 5000 });
const pastExam = file({ title: 'Geçen yılın vizesi', courseId: FIZIK, courseName: 'Fizik II', category: 'exam', sizeBytes: 200, starredAt: '2026-10-10T00:00:00Z' });
const capacitorPhoto = file({ title: 'Tahta', mimeType: 'image/jpeg', courseId: FIZIK, courseName: 'Fizik II', topicId: KAPASITOR, topicTitle: 'Kapasitörler', topicWeek: 2 });
const molLink = file({ kind: 'link', title: 'Mol videosu', url: 'https://youtu.be/x', mimeType: null, sizeBytes: null, storagePath: null, courseId: KIMYA, courseName: 'Kimya', topicId: MOL, topicTitle: 'Mol', topicWeek: 1 });
const general = file({ title: 'Ders programı', origin: 'assistant_doc', sizeBytes: 50 });
const all = [gaussNotes, pastExam, capacitorPhoto, molLink, general];

describe('guessCategory', () => {
  it('reads what a file is from its name, Turkish letters and case aside', () => {
    expect(guessCategory('Fizik VİZE 2023 Çözümleri')).toBe('exam');
    expect(guessCategory('Ödev 3 çözüm')).toBe('solution');
    expect(guessCategory('HW2')).toBe('homework');
    expect(guessCategory('Formül kağıdı')).toBe('summary');
    expect(guessCategory('Hafta 4 slaytları')).toBe('lecture');
    expect(guessCategory('Gauss', 'https://youtu.be/abc')).toBe('lecture');
    expect(guessCategory('Halliday Kitap Bölüm 23')).toBe('lecture');
    expect(guessCategory('Halliday kitap')).toBe('reading');
    expect(guessCategory('IMG_2041')).toBe('other');
  });

  it('folds one letter for one letter', () => {
    expect(foldTr('İSTANBUL Işık ÇĞŞÖÜ')).toBe('istanbul isik cgsou');
  });
});

describe('folders', () => {
  it('round-trips through the address, and anything odd is the root', () => {
    expect(parseFolder(folderParam({ kind: 'course', id: FIZIK }))).toEqual({ kind: 'course', id: FIZIK });
    expect(parseFolder('starred')).toEqual({ kind: 'starred' });
    expect(parseFolder('course:not-an-id')).toEqual({ kind: 'root' });
    expect(folderParam({ kind: 'root' })).toBeNull();
  });

  it('a course holds its topics’ files and its own; a topic only its own', () => {
    expect(filesInFolder(all, { kind: 'course', id: FIZIK }, places)).toEqual([gaussNotes, pastExam, capacitorPhoto]);
    expect(filesInFolder(all, { kind: 'topic', id: GAUSS }, places)).toEqual([gaussNotes]);
    expect(filesInFolder(all, { kind: 'general' }, places)).toEqual([general]);
    expect(filesInFolder(all, { kind: 'starred' }, places)).toEqual([pastExam]);
    expect(filesInFolder(all, { kind: 'assistant' }, places)).toEqual([general]);
  });

  it('an exam holds its topics’ files and the course’s own, not the other topics’', () => {
    expect(filesInFolder(all, { kind: 'exam', id: VIZE }, places)).toEqual([gaussNotes, pastExam]);
  });

  it('lists every course, the fullest first, and a course’s non-empty topics in syllabus order', () => {
    expect(courseFolders(all, places).map((folder) => [folder.name, folder.count])).toEqual([
      ['Fizik II', 3],
      ['Kimya', 1],
    ]);
    expect(topicFolders(all, FIZIK, places).map((folder) => folder.title)).toEqual(['Gauss Yasası', 'Kapasitörler']);
  });

  it('shows the exams of the coming weeks with how many files each has', () => {
    expect(examFolders(all, places, '2026-10-18')).toEqual([
      expect.objectContaining({ title: 'Fizik vize', daysLeft: 7, count: 2, courseName: 'Fizik II' }),
    ]);
    expect(examFolders(all, places, '2026-10-26')).toEqual([]);
  });

  it('names the way down', () => {
    expect(breadcrumbsOf({ kind: 'topic', id: GAUSS }, places).map((crumb) => crumb.label)).toEqual(['Dosyalar', 'Fizik II', 'Gauss Yasası']);
  });

  it('a MAS project is a folder of its own, its pages folders inside it; Genel keeps neither course nor project files', () => {
    const OKUMA = '77777777-7777-4777-8777-777777777777';
    const KITAP = '88888888-8888-4888-8888-888888888888';
    const withProjects: LibraryPlaces = {
      ...places,
      projects: [
        { id: OKUMA, title: 'Okuma', color: '#39ff88', status: 'active' },
        { id: '99999999-9999-4999-8999-999999999999', title: 'Bitmiş', color: null, status: 'completed' },
      ],
      projectPages: [{ id: KITAP, projectId: OKUMA, title: 'Suç ve Ceza', position: 0 }],
    };
    const onPage = file({ title: 'Alıntılar', projectId: OKUMA, projectPageId: KITAP });
    const onProject = file({ title: 'Okuma listesi', projectId: OKUMA });
    const files = [...all, onPage, onProject];
    expect(parseFolder(folderParam({ kind: 'projectPage', id: KITAP }))).toEqual({ kind: 'projectPage', id: KITAP });
    expect(parseFolder(`project:${OKUMA}`)).toEqual({ kind: 'project', id: OKUMA });
    expect(filesInFolder(files, { kind: 'project', id: OKUMA }, withProjects)).toEqual([onPage, onProject]);
    expect(filesInFolder(files, { kind: 'projectPage', id: KITAP }, withProjects)).toEqual([onPage]);
    expect(filesInFolder(files, { kind: 'general' }, withProjects)).toEqual([general]);
    expect(projectFolders(files, withProjects).map((folder) => [folder.title, folder.count])).toEqual([['Okuma', 2]]);
    expect(projectPageFolders(files, OKUMA, withProjects)).toEqual([{ id: KITAP, title: 'Suç ve Ceza', count: 1 }]);
    expect(breadcrumbsOf({ kind: 'projectPage', id: KITAP }, withProjects).map((crumb) => crumb.label)).toEqual(['Dosyalar', 'Okuma', 'Suç ve Ceza']);
  });
});

describe('filters and order', () => {
  it('filters by type, kind, course and star', () => {
    expect(filterFiles(all, { ...NO_FILTER, type: 'image' })).toEqual([capacitorPhoto]);
    expect(filterFiles(all, { ...NO_FILTER, category: 'exam' })).toEqual([pastExam]);
    expect(filterFiles(all, { ...NO_FILTER, courseId: 'none' })).toEqual([general]);
    expect(filterFiles(all, { ...NO_FILTER, courseId: KIMYA })).toEqual([molLink]);
    expect(filterFiles(all, { ...NO_FILTER, starred: true })).toEqual([pastExam]);
  });

  it('sorts by date, name, size, type and course', () => {
    expect(sortFiles(all, 'newest')[0]).toBe(general);
    expect(sortFiles(all, 'oldest')[0]).toBe(gaussNotes);
    expect(sortFiles(all, 'name').map((row) => row.title)).toEqual([
      'Ders programı',
      'Gauss slaytları',
      'Geçen yılın vizesi',
      'Mol videosu',
      'Tahta',
    ]);
    expect(sortFiles(all, 'largest').map((row) => row.title).slice(0, 2)).toEqual(['Gauss slaytları', 'Tahta']);
    expect(sortFiles(all, 'largest').at(-1)).toBe(molLink);
    expect(sortFiles(all, 'smallest')[0]).toBe(general);
    expect(sortFiles(all, 'type').at(-1)).toBe(molLink);
    expect(sortFiles(all, 'course').map((row) => row.courseName)).toEqual(['Fizik II', 'Fizik II', 'Fizik II', 'Kimya', null]);
  });

  it('finds every word in the name or the place', () => {
    expect(matchesQuery(gaussNotes, 'fizik gauss')).toBe(true);
    expect(matchesQuery(gaussNotes, 'GAUSS SLAYT')).toBe(true);
    expect(matchesQuery(gaussNotes, 'kimya')).toBe(false);
  });
});

describe('readingOf', () => {
  it('says how the assistant reads each file', () => {
    expect(readingOf(molLink)).toBeNull();
    expect(readingOf({ ...gaussNotes, noHandwriting: true, textStatus: 'text' })).toMatchObject({ label: 'Yalnızca metin', canScan: false });
    expect(readingOf({ ...gaussNotes, noHandwriting: true, textStatus: 'empty' })).toMatchObject({ label: 'Taranmış PDF', canScan: true });
    expect(readingOf(gaussNotes)).toMatchObject({ label: 'El yazısı taranacak', canScan: true });
    expect(readingOf({ ...gaussNotes, textStatus: 'ocr' })).toMatchObject({ label: 'Tarandı', canScan: false });
    expect(readingOf(capacitorPhoto)).toMatchObject({ label: 'Taranacak', canScan: true });
  });
});
