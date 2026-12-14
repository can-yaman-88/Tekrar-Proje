/** Shortest and longest note the server takes (the table's check constraint). */
export const FEEDBACK_MIN = 3;
export const FEEDBACK_MAX = 2000;

/** The page a note was written on: the path, without query or hash, kept short. */
export function feedbackPage(pathname: string): string {
  const path = pathname.split(/[?#]/, 1)[0] || '/';
  return path.length > 200 ? path.slice(0, 200) : path;
}

/** The note as it will be sent, or null when it is too short to send. */
export function cleanFeedback(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length < FEEDBACK_MIN) return null;
  return trimmed.slice(0, FEEDBACK_MAX);
}
