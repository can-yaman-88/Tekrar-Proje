// Modül kapatma for the outside AI: which part of Tekrar each tool works on.
//
// A tool whose part the student turned off reads nothing and writes nothing:
// it answers that the part is closed and where it is opened again (index.ts,
// callTool). With Dış Asistan itself turned off every tool answers so: the
// connection stays, and works again the moment the part is on. Tools that are
// not named here belong to the core of the app
// (plan, tasks, courses, exams, files, quizzes) and always work; inside them a
// closed part simply gets no work, as in the app itself.
import { APP } from '../_shared/domain/app-name.ts';
import { type AppModuleId, isModuleOpen, moduleClosedText } from '../_shared/domain/modules.ts';
import { McpToolError } from './errors.ts';

export const TOOL_MODULES: Readonly<Record<string, AppModuleId>> = {
  // Kartlar
  list_cards: 'cards',
  manage_cards: 'cards',
  create_flashcards: 'cards',
  // Defter (hata defteri)
  list_mistakes: 'notebook',
  update_mistake_book: 'notebook',
  quiz_to_mistake_book: 'notebook',
  // Notlar
  list_notes: 'notes',
  read_note: 'notes',
  create_note: 'notes',
  update_note: 'notes',
  manage_notes: 'notes',
  daily_note: 'notes',
  // Çalışma süreleri
  list_study_sessions: 'study_time',
  log_study_time: 'study_time',
  edit_study_session: 'study_time',
  // Okul takvimi
  list_school_updates: 'radar',
  sync_school_updates: 'radar',
  apply_school_updates: 'radar',
  dismiss_school_updates: 'radar',
  // Sınav analizi
  index_questions: 'exam_analysis',
  list_past_questions: 'exam_analysis',
  // Projeler (MAS ve Günüm)
  mas_get_state: 'mas',
  mas_get_day: 'mas',
  mas_list_tasks: 'mas',
  mas_read_project: 'mas',
  mas_change_tasks: 'mas',
  mas_manage_projects: 'mas',
  mas_manage_pages: 'mas',
  mas_manage_links: 'mas',
  mas_plan_goals: 'mas',
  mas_manage_routines: 'mas',
  mas_day: 'mas',
  mas_timer: 'mas',
  mas_project_notes: 'mas',
  // Gmail radarı
  mas_list_radar: 'gmail_radar',
  mas_manage_radar: 'gmail_radar',
};

/** What waits for the student belongs to a part too: draft cards, mistake proposals, school updates. */
export const PENDING_KIND_MODULE: Readonly<Record<string, AppModuleId | undefined>> = {
  cards: 'cards',
  mistakes: 'notebook',
  school: 'radar',
};

/** Parts a tool touches only when it is asked for one thing among others. */
const ARGUMENT_MODULES: Readonly<Record<string, (args: Record<string, unknown>) => readonly AppModuleId[]>> = {
  // "Görev yap" turns a mail into a MAS task.
  mas_manage_radar: (args) => (Array.isArray(args.convert) && args.convert.length > 0 ? ['mas'] : []),
  // Without a kind the list leaves the closed parts out by itself.
  list_pending_cards: (args) => {
    const part = PENDING_KIND_MODULE[args.kind as string];
    return part === undefined ? [] : [part];
  },
};

/** The kind "that part is closed" answer for a call, or null when its parts are on. */
export function closedModuleError(toolName: string, hidden: readonly string[], args: unknown = {}): McpToolError | null {
  if (!isModuleOpen(hidden, 'outside_assistant')) {
    return new McpToolError(
      'MODULE_CLOSED',
      `${moduleClosedText('outside_assistant')} Bağlantın duruyor ama öğrenci bu bölümü açana kadar ${APP.at} hiçbir şey okuyamaz ve yazamazsın: bunu ona söyle.`,
      { details: { module: 'outside_assistant' } },
    );
  }
  const own = Object.hasOwn(TOOL_MODULES, toolName) ? TOOL_MODULES[toolName] : undefined;
  const asked = Object.hasOwn(ARGUMENT_MODULES, toolName)
    ? ARGUMENT_MODULES[toolName]!((args ?? {}) as Record<string, unknown>)
    : [];
  const module = [...(own === undefined ? [] : [own]), ...asked].find((part) => !isModuleOpen(hidden, part));
  if (module === undefined) return null;
  return new McpToolError(
    'MODULE_CLOSED',
    `${moduleClosedText(module)} Öğrenci bu bölümü kendisi kapattı: bunu ona söyle ve işi bu bölüm olmadan bitir.`,
    { details: { module } },
  );
}
