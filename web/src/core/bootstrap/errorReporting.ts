import { reportError } from '@shared/api/telemetry';

/**
 * Browser noise that says nothing about the app: a layout loop the browser
 * recovers from itself, and errors from scripts on other origins (extensions,
 * injected widgets) that the browser strips down to "Script error.".
 */
const IGNORED_MESSAGES = [/ResizeObserver loop/i, /^Script error\.?$/i];

let installed = false;

/**
 * Catches what nothing else does — an error thrown in an event handler,
 * a timer or a promise chain outside React — and files it. Render errors are
 * filed by the route error boundary and by the root's onUncaughtError
 * (main.tsx); query and mutation failures by the query client. Idempotent.
 */
export function installErrorReporting(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (event) => {
    // A failed <img> or <script> load fires here too, without an error object or a message.
    if (!(event.error instanceof Error) && !event.message) return;
    if (IGNORED_MESSAGES.some((pattern) => pattern.test(event.message))) return;
    reportError(event.error ?? new Error(event.message), { source: 'global', where: 'window.error' });
  });

  window.addEventListener('unhandledrejection', (event) => {
    reportError(event.reason, { source: 'global', where: 'unhandledrejection' });
  });
}
