// Modül kapatma for the outside AI: which part of Tekrar each tool works on.
//
// A tool whose part the student turned off reads nothing and writes nothing:
// it answers that the part is closed and where it is opened again (index.ts,
// callTool). Tools that are not named here belong to the core of the app
// (plan, tasks, courses, exams, files, quizzes) and always work; inside them a
// closed part simply gets no work, as in the app itself.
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

/** The kind "that part is closed" answer for a tool, or null when its part is on. */
export function closedModuleError(toolName: string, hidden: readonly string[]): McpToolError | null {
  const module = Object.hasOwn(TOOL_MODULES, toolName) ? TOOL_MODULES[toolName] : undefined;
  if (module === undefined || isModuleOpen(hidden, module)) return null;
  return new McpToolError(
    'MODULE_CLOSED',
    `${moduleClosedText(module)} Öğrenci bu bölümü kendisi kapattı: bunu ona söyle ve işi bu bölüm olmadan bitir.`,
    { details: { module } },
  );
}
