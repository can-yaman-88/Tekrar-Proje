/**
 * Every address in the app, in one place: links and redirects use these, so a
 * route can move without a hunt for string literals.
 */
export const paths = {
  home: '/',
  signIn: '/sign-in',
  /** Aydınlatma metni: open to everyone, signed in or not. */
  privacy: '/gizlilik',
  week: '/week',
  weekShape: '/week/shape',
  checkIn: '/check-in',
  history: '/history',
  weeklySummary: '/weekly-summary',
  studyTime: '/study-time',
  notebook: '/notebook',
  reviewRadar: '/review-radar',
  progress: '/progress',
  settings: '/settings',
  assistant: '/assistant',
  /** Dış Asistan: what outside AIs (Claude, ChatGPT…) did, and the approvals they left. */
  outsideAssistant: '/dis-asistan',
  courses: '/courses',
  files: '/files',
  cards: '/cards',
  cardReview: '/cards/review',
  examAnalysis: '/exam-analysis',
  automation: '/automation',
  mas: '/mas',
  masWeekly: '/mas/weekly',
  masMonthly: '/mas/monthly',
  projects: '/projects',
  /** Günüm: MAS as a day planner (?date= for another day). */
  projectsDay: '/projects/day',
  radar: '/radar',
  notes: '/notes',
  notesGraph: '/notes/graph',
  /** Supabase Auth's OAuth server sends the student here when an outside AI asks to connect (MCP). */
  oauthConsent: '/oauth/consent',
  /** Where a password-reset link lands, signed in for the moment it takes to pick a new password. */
  resetPassword: '/reset-password',
  /** İlk kurulum: courses, topics, exams and time in four short questions, outside the app's frame. */
  welcome: '/hos-geldin',
} as const;

export type AppPath = (typeof paths)[keyof typeof paths];

/** Route patterns with parameters, as the router declares them. */
export const routePatterns = {
  task: '/tasks/:taskId',
  topic: '/topics/:topicId',
  exam: '/exams/:examId',
  assistantThread: '/assistant/:threadId',
  course: '/courses/:courseId',
  file: '/files/:fileId',
  document: '/documents/:messageId',
  quiz: '/quizzes/:messageId',
  note: '/notes/:noteId',
  project: '/projects/:projectId',
  projectPage: '/projects/:projectId/pages/:pageId',
} as const;

export const taskPath = (taskId: string): string => `/tasks/${encodeURIComponent(taskId)}`;
export const topicPath = (topicId: string): string => `/topics/${encodeURIComponent(topicId)}`;
export const examPath = (examId: string): string => `/exams/${encodeURIComponent(examId)}`;
/** The query parameter of a conversation that opens it at one message instead of its end. */
export const THREAD_MESSAGE_PARAM = 'mesaj';
/** A conversation; `messageId` opens it at that message (an outside AI's chats share one long record). */
export const assistantThreadPath = (threadId: string, messageId?: string | null): string =>
  `/assistant/${encodeURIComponent(threadId)}${messageId ? `?${THREAD_MESSAGE_PARAM}=${encodeURIComponent(messageId)}` : ''}`;
/** The query parameter of the Dış Asistan page that follows one outside AI conversation. */
export const OUTSIDE_CONVERSATION_PARAM = 'konusma';
/** Beside it: the AI's own chat (its MCP session). The chats of one AI share a thread; without this, all of them show. */
export const OUTSIDE_SESSION_PARAM = 'oturum';
/** Dış Asistan, following one outside AI conversation: the readable log that replaced the live canvas. */
export const outsideConversationPath = (threadId: string, sessionId?: string | null): string =>
  `/dis-asistan?${OUTSIDE_CONVERSATION_PARAM}=${encodeURIComponent(threadId)}${
    sessionId ? `&${OUTSIDE_SESSION_PARAM}=${encodeURIComponent(sessionId)}` : ''
  }`;
export const coursePath = (courseId: string): string => `/courses/${encodeURIComponent(courseId)}`;
/** A file of the library on its own page. */
export const filePath = (fileId: string): string => `/files/${encodeURIComponent(fileId)}`;
/** A document the assistant wrote (a study material or a research report) on its own page. */
export const documentPath = (messageId: string): string => `/documents/${encodeURIComponent(messageId)}`;
/** A canvas quiz (mini sınav, karışık set) on its own page, solved full size. */
export const quizPath = (messageId: string): string => `/quizzes/${encodeURIComponent(messageId)}`;
/**
 * A note of the library — an answer kept, the student's own — on its own page;
 * `edit` opens it for writing, `heading` scrolls to one of its headings,
 * `beside` opens another note next to it (split view), `pdf` a library PDF
 * next to it, `zen` the distraction-free writing mode.
 */
export const notePath = (
  noteId: string,
  options: { edit?: boolean; heading?: string | null; beside?: string | null; pdf?: string | null; page?: number | null; zen?: boolean } = {},
): string => {
  const query = new URLSearchParams();
  if (options.edit) query.set('edit', '1');
  if (options.heading) query.set('h', options.heading);
  if (options.beside) query.set('yan', options.beside);
  if (options.pdf) query.set('pdf', options.pdf);
  if (options.pdf && options.page) query.set('s', String(options.page));
  if (options.zen) query.set('zen', '1');
  const search = query.toString();
  return `/notes/${encodeURIComponent(noteId)}${search ? `?${search}` : ''}`;
};

/** Not merkezi, on a view: a kind, a tag, starred, archived, orphans… (see pages/notes). */
export const notesPath = (options: { view?: string | null; tag?: string | null; course?: string | null; q?: string | null } = {}): string => {
  const query = new URLSearchParams();
  if (options.view) query.set('view', options.view);
  if (options.tag) query.set('tag', options.tag);
  if (options.course) query.set('course', options.course);
  if (options.q) query.set('q', options.q);
  const search = query.toString();
  return search ? `/notes?${search}` : '/notes';
};

/** The knowledge graph; `focus` centres it on one note. */
export const notesGraphPath = (options: { focus?: string | null } = {}): string => (options.focus ? `/notes/graph?focus=${encodeURIComponent(options.focus)}` : '/notes/graph');

/** A row a question arrives pointing at, as if picked with @ or # — or a past exam question, a card. */
export interface AskRef {
  kind: 'course' | 'topic' | 'exam' | 'task' | 'attachment' | 'mistake' | 'question' | 'card' | 'note' | 'quiz';
  id: string;
}

/** "Bu kartı aklımda tutamıyorum": what the assistant (or an outside AI) is asked about a card. */
export const CARD_ASK_TEXT =
  'C1 kartını bir türlü aklımda tutamıyorum. Önce bana başka bir yoldan kısaca anlat, sonra onu daha küçük kartlara böl.';

/** "Bu kartı aklımda tutamıyorum": the card goes to the assistant, which may rewrite it as drafts. */
export const cardAskPath = (cardId: string): string => assistantAskPath(CARD_ASK_TEXT, { kind: 'card', id: cardId }, { needs: 'files' });

/** Kartlar, opened on one card or on the drafts waiting for approval. */
export const cardsPath = (options: { card?: string; drafts?: boolean; topic?: string } = {}): string => {
  const query = new URLSearchParams();
  if (options.card) query.set('card', options.card);
  if (options.drafts) query.set('drafts', '1');
  if (options.topic) query.set('topic', options.topic);
  const search = query.toString();
  return search ? `/cards?${search}` : '/cards';
};

/** A study session, all due cards or only a topic's, a course's or an exam's — `from: 'today'` leads back to Bugün. */
export const cardReviewPath = (
  filter: { topic?: string | null; course?: string | null; exam?: string | null; from?: 'today' | null } = {},
): string => {
  const query = new URLSearchParams();
  if (filter.topic) query.set('topic', filter.topic);
  if (filter.course) query.set('course', filter.course);
  if (filter.exam) query.set('exam', filter.exam);
  if (filter.from) query.set('from', filter.from);
  const search = query.toString();
  return search ? `/cards/review?${search}` : '/cards/review';
};

/** Sınav analizi, on a course — and a question in view. */
export const examAnalysisPath = (options: { course?: string | null; question?: string | null } = {}): string => {
  const query = new URLSearchParams();
  if (options.course) query.set('course', options.course);
  if (options.question) query.set('q', options.question);
  const search = query.toString();
  return search ? `/exam-analysis?${search}` : '/exam-analysis';
};

const ASK_TOKEN_KEY = 'tekrar.askToken';
let memoryAskToken: string | null = null;

/**
 * This tab's secret for "Asistana sor" links (security report R-02). Links the
 * app builds carry it; a link from outside (a mail, another site, a link in
 * an answer) cannot know it, so it may only fill the box: it never sends by
 * itself and never turns a toggle on.
 */
export const inAppAskToken = (): string => {
  try {
    const stored = window.sessionStorage.getItem(ASK_TOKEN_KEY);
    if (stored) return stored;
  } catch {
    // No storage: the token lives as long as this page.
  }
  if (!memoryAskToken) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    memoryAskToken = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  try {
    window.sessionStorage.setItem(ASK_TOKEN_KEY, memoryAskToken);
  } catch {
    // As above.
  }
  return memoryAskToken;
};

/** What an "Asistana sor" address may do: only the app's own links send or turn toggles on. */
export interface AskPermission {
  needs: 'files' | 'web' | 'write' | null;
  send: boolean;
  /** The address asked to send or to turn a toggle on, but it came from outside the app. */
  heldBack: boolean;
}

export const askPermission = (params: URLSearchParams): AskPermission => {
  const raw = params.get('needs');
  const asked = raw === 'files' || raw === 'web' || raw === 'write' ? raw : null;
  const wantsSend = params.get('send') === '1' && (params.get('ask') ?? '').trim().length > 0;
  const token = params.get('t');
  const fromApp = token !== null && token.length > 0 && token === inAppAskToken();
  if (fromApp) return { needs: asked, send: wantsSend, heldBack: false };
  return { needs: null, send: false, heldBack: wantsSend || asked !== null };
};

/**
 * A new assistant conversation with a question already in the box — and,
 * optionally, the rows it is about pointed at, and a toggle it needs turned
 * on ("files" for a worksheet or a quiz). With `threadId` the question goes
 * into that conversation instead; with `send` it is sent at once. Sending and
 * toggles work only for links built here (they carry this tab's token).
 */
export const assistantAskPath = (
  text: string,
  ref?: AskRef | readonly AskRef[],
  options: { needs?: 'files' | 'web' | 'write'; threadId?: string | null; send?: boolean; intent?: 'guide' } = {},
): string => {
  const query = new URLSearchParams({ ask: text });
  const refs = ref === undefined ? [] : 'kind' in ref ? [ref] : ref;
  for (const one of refs) query.append('ref', `${one.kind}:${one.id}`);
  if (options.needs) query.set('needs', options.needs);
  if (options.send) query.set('send', '1');
  if (options.intent) query.set('intent', options.intent);
  if (options.needs || options.send) query.set('t', inAppAskToken());
  return `${options.threadId ? assistantThreadPath(options.threadId) : '/assistant'}?${query.toString()}`;
};

/**
 * Rehber: a new conversation with the assistant as the app's guide, which
 * reads the app's guide and the student's first steps and changes nothing.
 * Empty text opens the box for the student to ask; with `send` the question
 * goes at once (the "?" button of the top bar).
 */
export const guidePath = (text = '', options: { send?: boolean } = {}): string =>
  assistantAskPath(text, undefined, { send: options.send, intent: 'guide' });

/**
 * "Asistanla çalış" on a task's page: a new conversation pointed at the task
 * (its chip already in the box), kept among the task's attachments once sent.
 */
export const assistantTaskPath = (taskId: string): string => `/assistant?${new URLSearchParams({ task: taskId }).toString()}`;

/** The file library, opened in a folder: "course:<id>", "topic:<id>", "exam:<id>", "starred"… */
export const filesPath = (folder?: string | null): string =>
  folder ? `/files?${new URLSearchParams({ in: folder }).toString()}` : '/files';

/** The notebook page, opened on its reviews or mistakes tab. */
export const notebookPath = (tab: 'reviews' | 'mistakes' = 'reviews'): string =>
  tab === 'mistakes' ? '/notebook?tab=mistakes' : '/notebook';

/** Not otomasyonu's tabs. */
export type AutomationTab = 'notes' | 'exam' | 'prompt' | 'logs';

/**
 * Not otomasyonu, on a tab — and, from a library PDF, ready to clean it
 * (`clean`) or with it among an exam's sources (`source`); `job` opens a
 * job's log on the Loglar tab.
 */
export const automationPath = (options: { tab?: AutomationTab; clean?: string; source?: string; job?: string } = {}): string => {
  const query = new URLSearchParams();
  if (options.tab && options.tab !== 'notes') query.set('tab', options.tab);
  if (options.clean) query.set('clean', options.clean);
  if (options.source) query.set('source', options.source);
  if (options.job) query.set('job', options.job);
  const search = query.toString();
  return search ? `/automation?${search}` : '/automation';
};

/** MAS · Haftalık, on the week that starts on `weekStart` (a Monday); none: this week. */
export const masWeekPath = (weekStart?: string | null): string => (weekStart ? `/mas/weekly?week=${encodeURIComponent(weekStart)}` : '/mas/weekly');

/** MAS · Aylık, on a month ("2026-11-01" or "2026-11"); none: this month. */
export const masMonthPath = (month?: string | null): string => (month ? `/mas/monthly?month=${encodeURIComponent(month.slice(0, 7))}` : '/mas/monthly');

/** Günüm on a day; none: today. */
export const projectsDayPath = (date?: string | null): string => (date ? `/projects/day?date=${encodeURIComponent(date)}` : '/projects/day');

/** A MAS project's own room (Projeler › P1). */
export const projectPath = (projectId: string): string => `/projects/${encodeURIComponent(projectId)}`;

/** A page of a MAS project (Projeler › P1 › a book, a module). */
export const projectPagePath = (projectId: string, pageId: string): string =>
  `/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(pageId)}`;

/** The day's board with the backlog dialog open. */
export const backlogPath = '/?backlog=open';

/** Hafta with the plan preview already open: a first step or a card can lead straight to it. */
export const weekPlanPath = (): string => `${paths.week}?planla=1`;

/** İlk kurulum at the question a first step belongs to; the plan step opens the plan itself. */
export const WELCOME_STEP_PARAM = 'adim';
export const welcomePath = (step: 'courses' | 'topics' | 'exams' | 'capacity' | 'first_plan'): string =>
  step === 'first_plan' ? weekPlanPath() : `${paths.welcome}?${WELCOME_STEP_PARAM}=${['courses', 'topics', 'exams', 'capacity'].indexOf(step) + 1}`;


/** The Ayarlar cards other screens link to, by the id their wrapper carries. */
export const SETTINGS_SECTIONS = {
  syllabus: 'izlence',
  termWeek: 'donem-haftasi',
  classSchedule: 'ders-programi',
  studyStyle: 'calisma-duzeni',
  capacity: 'kapasite',
  aiKey: 'yapay-zeka-anahtari',
  outsideAi: 'dis-yapay-zeka',
} as const;
export type SettingsSection = keyof typeof SETTINGS_SECTIONS;

/** Ayarlar, scrolled to one of its cards. */
export const settingsPath = (section: SettingsSection): string => `${paths.settings}#${SETTINGS_SECTIONS[section]}`;

/**
 * Google sends the student back to /mas, the one address registered with the
 * OAuth client. The state says whose return it is: "gcal:" belongs to the
 * calendar's card on Ayarlar, the rest to the Gmail radar on Okul takvimi.
 * Null when the address is not a return from Google.
 */
export function googleReturnPath(pathname: string, search: string): string | null {
  const params = new URLSearchParams(search);
  const state = params.get('state');
  if (pathname !== paths.mas || state === null || !(params.has('code') || params.has('error'))) return null;
  return state.startsWith('gcal:') ? `${paths.settings}${search}#google-takvim` : `${paths.radar}${search}`;
}
