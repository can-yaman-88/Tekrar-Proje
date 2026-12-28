import { AppShell, GuestOnly, lazyPage, ProfileGate, RequireAuth, RouteErrorBoundary } from '@core/index';
import { NotFoundPage } from '@pages/not-found';
import { BASE_PATH, paths, routePatterns } from '@shared/config';
import type { RouteHandle } from '@shared/lib/router';
import { FullPageLoader } from '@shared/ui';
import { createBrowserRouter, Navigate } from 'react-router';

const titled = (title: string): RouteHandle => ({ title });

/**
 * Every screen and where it lives. Pages load on first visit, each in its own
 * chunk. The menu's sections and tabs (shared/config/sections) list the same screens.
 */
export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorBoundary />,
    hydrateFallbackElement: <FullPageLoader label="Yükleniyor…" />,
    children: [
      {
        // The aydınlatma metni: open signed in or not.
        path: paths.privacy,
        handle: titled('Aydınlatma Metni'),
        lazy: lazyPage(() => import('@pages/privacy'), 'PrivacyPage'),
      },
      {
        element: <GuestOnly />,
        children: [
          {
            path: paths.signIn,
            lazy: lazyPage(() => import('@pages/sign-in'), 'SignInPage'),
          },
        ],
      },
      {
        element: <RequireAuth />,
        children: [
          {
            // An outside AI asking to connect: a page of its own, without the app's frame.
            path: paths.oauthConsent,
            handle: titled('Bağlantı izni'),
            lazy: lazyPage(() => import('@pages/oauth-consent'), 'OAuthConsentPage'),
          },
          {
            // The "Şifremi unuttum" link signs the student in for this one step; Settings links here too.
            path: paths.resetPassword,
            handle: titled('Yeni şifre'),
            lazy: lazyPage(() => import('@pages/reset-password'), 'ResetPasswordPage'),
          },
          {
            // These follow the student's own settings: they open once the profile is read.
            element: <ProfileGate />,
            children: [
              {
                // İlk kurulum: a new account's first visit, before the app's frame.
                path: paths.welcome,
                handle: titled('Hoş geldin'),
                lazy: lazyPage(() => import('@pages/welcome'), 'WelcomePage'),
              },
              {
                element: <AppShell />,
                children: [
                  {
                    // A screen that fails is replaced inside the shell; the menu stays.
                    errorElement: <RouteErrorBoundary />,
                    children: [
                      {
                        index: true,
                        handle: titled('Bugün'),
                        lazy: lazyPage(() => import('@pages/today'), 'TodayPage'),
                      },
                      {
                        path: paths.week,
                        handle: titled('Hafta'),
                        lazy: lazyPage(() => import('@pages/week'), 'WeekPage'),
                      },
                      {
                        path: routePatterns.task,
                        handle: titled('Görev'),
                        lazy: lazyPage(() => import('@pages/task-detail'), 'TaskDetailPage'),
                      },
                      {
                        path: paths.checkIn,
                        handle: titled('Günlük değerlendirme'),
                        lazy: lazyPage(() => import('@pages/check-in'), 'CheckInPage'),
                      },
                      {
                        path: paths.history,
                        handle: titled('Geçmiş'),
                        lazy: lazyPage(() => import('@pages/history'), 'HistoryPage'),
                      },
                      {
                        path: paths.examAnalysis,
                        handle: titled('Sınav analizi'),
                        lazy: lazyPage(() => import('@pages/exam-analysis'), 'ExamAnalysisPage'),
                      },
                      {
                        path: paths.cards,
                        handle: titled('Kartlar'),
                        lazy: lazyPage(() => import('@pages/cards'), 'CardsPage'),
                      },
                      {
                        path: paths.cardReview,
                        handle: titled('Kart çalış'),
                        lazy: lazyPage(() => import('@pages/card-review'), 'CardReviewPage'),
                      },
                      {
                        path: paths.weeklySummary,
                        handle: titled('Haftalık özet'),
                        lazy: lazyPage(() => import('@pages/weekly-summary'), 'WeeklySummaryPage'),
                      },
                      {
                        path: paths.studyTime,
                        handle: titled('Çalışma süreleri'),
                        lazy: lazyPage(() => import('@pages/study-time'), 'StudyTimePage'),
                      },
                      {
                        path: paths.notebook,
                        handle: titled('Defter'),
                        lazy: lazyPage(() => import('@pages/notebook'), 'NotebookPage'),
                      },
                      {
                        path: paths.reviewRadar,
                        handle: titled('Zayıf konular'),
                        lazy: lazyPage(() => import('@pages/review-radar'), 'ReviewRadarPage'),
                      },
                      {
                        path: paths.progress,
                        handle: titled('Gidişat'),
                        lazy: lazyPage(() => import('@pages/progress'), 'ProgressPage'),
                      },
                      {
                        path: routePatterns.topic,
                        handle: titled('Konu'),
                        lazy: lazyPage(() => import('@pages/topic-review'), 'TopicReviewPage'),
                      },
                      {
                        path: routePatterns.exam,
                        handle: titled('Sınav modu'),
                        lazy: lazyPage(() => import('@pages/exam-mode'), 'ExamModePage'),
                      },
                      {
                        path: paths.courses,
                        handle: titled('Dersler'),
                        lazy: lazyPage(() => import('@pages/courses'), 'CoursesPage'),
                      },
                      {
                        path: routePatterns.course,
                        handle: titled('Ders'),
                        lazy: lazyPage(() => import('@pages/course-detail'), 'CourseDetailPage'),
                      },
                      {
                        // One header and tab bar, three views: today, the week, the month.
                        path: paths.mas,
                        handle: titled('MAS'),
                        lazy: lazyPage(() => import('@pages/mas'), 'MasLayout'),
                        children: [
                          { index: true, lazy: lazyPage(() => import('@pages/mas'), 'MasDailyView') },
                          {
                            path: paths.masWeekly,
                            handle: titled('MAS · Haftalık'),
                            lazy: lazyPage(() => import('@pages/mas'), 'MasWeeklyView'),
                          },
                          {
                            path: paths.masMonthly,
                            handle: titled('MAS · Aylık'),
                            lazy: lazyPage(() => import('@pages/mas'), 'MasMonthlyView'),
                          },
                        ],
                      },
                      {
                        path: paths.projects,
                        handle: titled('Projeler'),
                        lazy: lazyPage(() => import('@pages/projects'), 'ProjectsPage'),
                      },
                      {
                        // Günüm: Projeler as a day planner (before /projects/:projectId).
                        path: paths.projectsDay,
                        handle: titled('Günüm'),
                        lazy: lazyPage(() => import('@pages/day-planner'), 'DayPlannerPage'),
                      },
                      {
                        path: routePatterns.project,
                        handle: titled('Proje'),
                        lazy: lazyPage(() => import('@pages/project-detail'), 'ProjectDetailPage'),
                      },
                      {
                        path: routePatterns.projectPage,
                        handle: titled('Proje sayfası'),
                        lazy: lazyPage(() => import('@pages/project-page'), 'ProjectPagePage'),
                      },
                      {
                        // Okul (Moodle) and Gmail radars, side by side.
                        path: paths.radar,
                        handle: titled('Okul takvimi'),
                        lazy: lazyPage(() => import('@pages/radar'), 'RadarPage'),
                      },
                      {
                        // What outside AIs did over MCP, and the approvals they left.
                        path: paths.outsideAssistant,
                        handle: titled('Dış Asistan'),
                        lazy: lazyPage(() => import('@pages/outside-assistant'), 'OutsideAssistantPage'),
                      },
                      {
                        path: paths.assistant,
                        handle: titled('Asistan'),
                        lazy: lazyPage(() => import('@pages/assistant'), 'AssistantPage'),
                      },
                      {
                        path: routePatterns.assistantThread,
                        handle: titled('Asistan'),
                        lazy: lazyPage(() => import('@pages/assistant'), 'AssistantPage'),
                      },
                      {
                        path: paths.files,
                        handle: titled('Dosyalar'),
                        lazy: lazyPage(() => import('@pages/files'), 'FilesPage'),
                      },
                      {
                        path: routePatterns.file,
                        handle: titled('Dosya'),
                        lazy: lazyPage(() => import('@pages/file-detail'), 'FileDetailPage'),
                      },
                      {
                        path: routePatterns.document,
                        handle: titled('Belge'),
                        lazy: lazyPage(() => import('@pages/document'), 'DocumentPage'),
                      },
                      {
                        path: routePatterns.quiz,
                        handle: titled('Canlı sınav'),
                        lazy: lazyPage(() => import('@pages/quiz'), 'QuizPage'),
                      },
                      {
                        path: paths.notes,
                        handle: titled('Notlar'),
                        lazy: lazyPage(() => import('@pages/notes'), 'NotesPage'),
                      },
                      {
                        path: paths.notesGraph,
                        handle: titled('Bilgi grafiği'),
                        lazy: lazyPage(() => import('@pages/note-graph'), 'NoteGraphPage'),
                      },
                      {
                        path: routePatterns.note,
                        handle: titled('Not'),
                        lazy: lazyPage(() => import('@pages/note'), 'NotePage'),
                      },
                      {
                        path: paths.automation,
                        handle: titled('Not otomasyonu'),
                        lazy: lazyPage(() => import('@pages/automation'), 'AutomationPage'),
                      },
                      {
                        path: paths.settings,
                        handle: titled('Ayarlar'),
                        lazy: lazyPage(() => import('@pages/settings'), 'SettingsPage'),
                      },
                      // The first-steps list this page once held is the first run now.
                      { path: '/kurulum', element: <Navigate to={paths.welcome} replace /> },

                      // Already in the main bundle: the error boundary shows it for a 404 too.
                      { path: '*', handle: titled('Sayfa bulunamadı'), Component: NotFoundPage },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
], { basename: BASE_PATH || '/' });
