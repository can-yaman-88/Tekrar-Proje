import { NO_SETUP_FACTS } from '@domain/setup-guide';
import { classSessionRepository } from '@entities/class-session';
import { courseRepository, type CourseWithStats } from '@entities/course';
import { type Exam, examRepository, type NewExam } from '@entities/exam';
import { masRepository } from '@entities/mas';
import { type Profile, profileRepository } from '@entities/profile';
import { setupGuideRepository } from '@entities/setup-guide';
import { syllabusUploadRepository } from '@entities/syllabus-upload';
import { taskRepository } from '@entities/task';
import { taskSessionRepository } from '@entities/task-session';
import { type NewTopic, topicRepository } from '@entities/topic';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WelcomePage } from './WelcomePage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The account as the server would hold it. */
interface Account {
  courses: (CourseWithStats & { generalStudy: boolean; termStartDate: string | null })[];
  topics: Record<string, NewTopic[]>;
  exams: (NewExam & { id: string })[];
  blocked: readonly number[];
  overrides: Readonly<Record<number, number>>;
  welcomedAt: string | null;
  studyStyle: Profile['studyStyle'];
}

let account: Account;
let root: Root;
let host: HTMLElement;

function Where() {
  const { pathname, search } = useLocation();
  return <output data-where={pathname + search} />;
}
const where = () => host.querySelector<HTMLElement>('output[data-where]')?.dataset.where;

function mockServer() {
  const of = (id: string) => account.courses.find((course) => course.id === id)!;
  vi.spyOn(courseRepository, 'listWithStats').mockImplementation(async () =>
    account.courses.map((course) => ({ ...course, topicCount: account.topics[course.id]?.length ?? 0 })),
  );
  vi.spyOn(courseRepository, 'listTerms').mockImplementation(async () => account.courses.map(({ id, termStartDate }) => ({ id, termStartDate })));
  vi.spyOn(courseRepository, 'getById').mockImplementation(async (id) => ({ ...of(id) }));
  vi.spyOn(courseRepository, 'create').mockImplementation(async (draft) => {
    const id = `c${account.courses.length + 1}`;
    account.courses.push({ id, name: draft.name, code: null, colorHex: draft.colorHex, archivedAt: null, topicCount: 0, nextExam: null, generalStudy: false, termStartDate: null });
    return id;
  });
  vi.spyOn(courseRepository, 'setTermStart').mockImplementation(async (ids, start) => ids.forEach((id) => (of(id).termStartDate = start)));
  vi.spyOn(courseRepository, 'setGeneralStudy').mockImplementation(async (id, on) => void (of(id).generalStudy = on));
  vi.spyOn(topicRepository, 'listForCourse').mockResolvedValue([]);
  vi.spyOn(topicRepository, 'addToCourse').mockImplementation(async (id, topics) => {
    account.topics[id] = [...(account.topics[id] ?? []), ...topics];
    return topics.map((_, index) => `t${index}`);
  });
  vi.spyOn(examRepository, 'create').mockImplementation(async (exam) => {
    account.exams.push({ ...exam, id: `e${account.exams.length + 1}` });
    return `e${account.exams.length}`;
  });
  vi.spyOn(examRepository, 'listBetween').mockImplementation(async () =>
    account.exams.map((exam): Exam => ({ id: exam.id, kind: exam.kind, title: exam.title, examDate: exam.examDate, startTime: null, course: of(exam.courseId), topicCount: 0 })),
  );
  vi.spyOn(syllabusUploadRepository, 'listWaitingFindings').mockResolvedValue([]);
  vi.spyOn(setupGuideRepository, 'get').mockImplementation(async () => ({ facts: NO_SETUP_FACTS, state: { closedAt: null, welcomedAt: account.welcomedAt } }));
  vi.spyOn(setupGuideRepository, 'save').mockImplementation(async (state) => void (account.welcomedAt = state.welcomedAt));
  vi.spyOn(profileRepository, 'get').mockImplementation(async () => ({ blockedWeekdays: [...account.blocked], capacityOverrides: { ...account.overrides }, llmKeyHint: null, llmKeySetAt: null, studyStyle: account.studyStyle }) as unknown as Profile);
  vi.spyOn(profileRepository, 'setBlockedWeekdays').mockImplementation(async (days) => void (account.blocked = days));
  vi.spyOn(profileRepository, 'setCapacityOverrides').mockImplementation(async (overrides) => void (account.overrides = overrides));
  vi.spyOn(profileRepository, 'setStudyStyle').mockImplementation(async (style) => {
    account.studyStyle = style;
    return { kept: 0, started: 0 };
  });
  vi.spyOn(taskRepository, 'listCompletedSince').mockResolvedValue([]);
  vi.spyOn(taskSessionRepository, 'listSince').mockResolvedValue([]);
  vi.spyOn(taskSessionRepository, 'listLooseSince').mockResolvedValue([]);
  vi.spyOn(classSessionRepository, 'list').mockResolvedValue([]);
  vi.spyOn(masRepository, 'listTasks').mockResolvedValue([]);
}

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function open(at = '/hos-geldin') {
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
        <MemoryRouter initialEntries={[at]}>
          <Where />
          <Routes>
            <Route path="/hos-geldin" element={<WelcomePage />} />
            <Route path="*" element={<p>uygulama</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await settle();
}

const button = (text: string, inside: ParentNode = host) => [...inside.querySelectorAll('button')].find((item) => item.textContent?.trim() === text || item.getAttribute('aria-label') === text);
async function press(element: HTMLElement | undefined) {
  expect(element, 'düğme yok').toBeTruthy();
  await act(async () => element!.click());
  await settle();
}
async function fill(field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null, value: string) {
  expect(field, 'alan yok').toBeTruthy();
  const prototype = Object.getPrototypeOf(field) as object;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
    field!.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  await settle();
}
async function submit(form: HTMLFormElement | null | undefined) {
  await act(async () => form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await settle();
}
const labelled = <T extends HTMLElement>(text: string) => {
  const label = [...host.querySelectorAll('label')].find((item) => item.textContent?.trim() === text);
  return label ? (host.querySelector<T>(`#${CSS.escape(label.htmlFor)}`) ?? null) : null;
};
async function addCourse(name: string) {
  const field = host.querySelector<HTMLInputElement>('input[name=courseName]');
  await fill(field, name);
  await submit(field?.closest('form'));
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  // Monday, 1 March 2027.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 2, 1, 12) });
  host = document.createElement('div');
  document.body.append(host);
  account = { courses: [], topics: {}, exams: [], blocked: [], overrides: {}, welcomedAt: null, studyStyle: 'standard' };
  mockServer();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('ilk kurulum', () => {
  it('dört soruyla ders, konu, sınav ve vakit yazılır, sonunda haftanın planı açılır', async () => {
    await open();
    expect(host.textContent).toContain('Bu dönem hangi derslerin var?');
    expect(host.textContent).not.toContain('anahtar');
    expect(button('Devam')?.disabled).toBe(true);

    await addCourse('Statik');
    await addCourse('Tarih');
    expect(account.courses.map((course) => course.name)).toEqual(['Statik', 'Tarih']);
    await press(button('Devam'));

    // Konular: one course by a pasted list, the other without topics.
    expect(where()).toBe('/hos-geldin?adim=2');
    await press(button('Konuları yapıştır'));
    const dialog = host.querySelector('dialog')!;
    await fill(dialog.querySelector('textarea'), 'Hafta 1: Vektörler\nHafta 2: Kuvvetler\nHafta 3: Denge');
    await press([...dialog.querySelectorAll('button')].find((item) => item.textContent?.includes('3 konu')));
    expect(account.topics.c1).toEqual([
      { title: 'Vektörler', weekNumber: 1 },
      { title: 'Kuvvetler', weekNumber: 2 },
      { title: 'Denge', weekNumber: 3 },
    ]);
    await press(button('Konusuz çalış'));
    expect(account.courses[1]?.generalStudy).toBe(true);
    await fill(labelled<HTMLSelectElement>('Bu hafta derslerin kaçıncı haftası?'), '2');
    expect(account.courses.map((course) => course.termStartDate)).toEqual(['2027-02-22', '2027-02-22']);
    await press(button('Devam'));

    // Sınavlar.
    await fill(host.querySelector<HTMLInputElement>('input[name=examDate]'), '2027-03-20');
    await submit(host.querySelector<HTMLInputElement>('input[name=examDate]')?.closest('form'));
    expect(account.exams.map((exam) => [exam.courseId, exam.examDate])).toEqual([['c1', '2027-03-20']]);
    expect(host.querySelector('ul[aria-label="Eklediğin sınavlar"]')?.textContent).toContain('Statik · Vize 1');
    await press(button('Devam'));

    // Vakit: two hours a day, nothing on Sunday.
    await press(button('Günde 2 saat'));
    for (let turn = 0; turn < 4; turn += 1) await press(button('Pazar azalt'));
    expect(host.textContent).toContain('12 sa');
    // And how a topic is studied: the recommended way is picked already.
    expect(host.querySelector<HTMLInputElement>('input[type=radio][value=standard]')?.checked).toBe(true);
    await press(host.querySelector<HTMLInputElement>('input[type=radio][value=simple]') ?? undefined);
    expect(account.studyStyle).toBe('standard');
    await press(button('İlk haftamı göster'));

    expect(account.overrides).toEqual({ 1: 120, 2: 120, 3: 120, 4: 120, 5: 120, 6: 120 });
    expect(account.blocked).toEqual([7]);
    expect(account.studyStyle).toBe('simple');
    expect(account.welcomedAt).not.toBeNull();
    expect(where()).toBe('/week?planla=1');
  });

  it('dokunulmayan vakit yazılmaz: uygulama kendisi öğrenir', async () => {
    account.courses.push({ id: 'c1', name: 'Statik', code: null, colorHex: null, archivedAt: null, topicCount: 0, nextExam: null, generalStudy: true, termStartDate: null });
    await open('/hos-geldin?adim=4');
    await press(button('İlk haftamı göster'));
    expect(profileRepository.setCapacityOverrides).not.toHaveBeenCalled();
    expect(profileRepository.setStudyStyle).not.toHaveBeenCalled();
    expect(where()).toBe('/week?planla=1');
  });

  it('kaydederken düğmeler bekler: iki kez basmak iki kez yazmaz', async () => {
    account.courses.push({ id: 'c1', name: 'Statik', code: null, colorHex: null, archivedAt: null, topicCount: 0, nextExam: null, generalStudy: true, termStartDate: null });
    let done = () => {};
    vi.mocked(profileRepository.setCapacityOverrides).mockImplementation(
      (overrides) => new Promise((resolve) => (done = () => ((account.overrides = overrides), resolve()))),
    );
    // The style's own answer waits too: between the two saves nothing may be pressed either.
    let styleDone = () => {};
    vi.mocked(profileRepository.setStudyStyle).mockImplementation(
      (style) => new Promise((resolve) => (styleDone = () => ((account.studyStyle = style), resolve({ kept: 0, started: 0 })))),
    );
    await open('/hos-geldin?adim=4');
    await press(button('Günde 1 saat'));
    await press(host.querySelector<HTMLInputElement>('input[type=radio][value=simple]') ?? undefined);
    const waiting = () => [button('İlk haftamı göster'), button('Sonra yaparım'), button('Geri')].map((item) => item?.disabled);

    await press(button('İlk haftamı göster'));
    expect(waiting()).toEqual([true, true, true]);
    await act(async () => done());
    expect(waiting()).toEqual([true, true, true]);
    await settle();
    expect(waiting()).toEqual([true, true, true]);
    expect(where()).toBe('/hos-geldin?adim=4');
    await act(async () => styleDone());
    await settle();

    expect(profileRepository.setCapacityOverrides).toHaveBeenCalledTimes(1);
    expect(profileRepository.setStudyStyle).toHaveBeenCalledTimes(1);
    expect(setupGuideRepository.save).toHaveBeenCalledTimes(1);
    expect(where()).toBe('/week?planla=1');
  });

  it('kaydedilemezse öğrenci sorusunda kalır ve yeniden deneyebilir', async () => {
    account.courses.push({ id: 'c1', name: 'Statik', code: null, colorHex: null, archivedAt: null, topicCount: 0, nextExam: null, generalStudy: true, termStartDate: null });
    vi.mocked(profileRepository.setStudyStyle).mockRejectedValueOnce(new Error('yok'));
    await open('/hos-geldin?adim=4');
    await press(host.querySelector<HTMLInputElement>('input[type=radio][value=simple]') ?? undefined);
    await press(button('İlk haftamı göster'));
    expect([where(), account.welcomedAt]).toEqual(['/hos-geldin?adim=4', null]);
    await press(button('İlk haftamı göster'));
    expect([where(), account.studyStyle]).toEqual(['/week?planla=1', 'simple']);
  });

  it('dersler başlamadıysa başlayacağı gün sorulur', async () => {
    account.courses.push({ id: 'c1', name: 'Statik', code: null, colorHex: null, archivedAt: null, topicCount: 0, nextExam: null, generalStudy: false, termStartDate: null });
    await open('/hos-geldin?adim=2');
    await fill(labelled<HTMLSelectElement>('Bu hafta derslerin kaçıncı haftası?'), '0');
    await fill(host.querySelector<HTMLInputElement>('input[aria-label="Dersler hangi gün başlıyor?"]'), '2027-03-10');
    expect(account.courses[0]?.termStartDate).toBe('2027-03-08');
    expect(host.textContent).toContain('Haftası gelmeyen konular plana girmez.');
  });

  it('ders yokken sonraki sorulara geçilmez; "Sonra yaparım" uygulamaya götürür', async () => {
    await open('/hos-geldin?adim=3');
    expect(host.textContent).toContain('Bu dönem hangi derslerin var?');
    await press(button('Sonra yaparım'));
    expect(account.welcomedAt).not.toBeNull();
    expect(where()).toBe('/');
  });
});
