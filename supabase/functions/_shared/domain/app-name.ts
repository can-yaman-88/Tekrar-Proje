// The app's name, in one place: every screen, message, document and prompt
// takes it from here. It is Rondelet since 2026-12-28; before that it was
// Tekrar, which is also the Turkish word for a review ("tekrar görevi",
// "Aralıklı tekrar", the card button "Tekrar"). That word is no name: it stays.
//
// What a machine reads keeps the first name, because something breaks when it
// changes: TEKRAR_ settings, tekrar.* keys in the browser, tekrar:// resources,
// tekrar-sync, table and column names (AGENTS.md, "The name").

export const APP_NAME = 'Rondelet';

/** The name in the files a student downloads: "rondelet-verilerim-2026-12-28.json". */
export const APP_SLUG = 'rondelet';

/**
 * The name with its Turkish case endings, which follow the way it is read. A
 * new name means checking these too: `${APP.at} ara` → "Rondelet'te ara".
 */
export const APP = {
  /** Whose: "Rondelet'in planlayıcıları". */
  of: `${APP_NAME}'in`,
  /** What: "Rondelet'i aç". */
  it: `${APP_NAME}'i`,
  /** Where to: "Rondelet'e bağla". */
  to: `${APP_NAME}'e`,
  /** Where: "Rondelet'te açtım". */
  at: `${APP_NAME}'te`,
  /** Where from: "Rondelet'ten gönder". */
  from: `${APP_NAME}'ten`,
  /** Which one, there: "Rondelet'teki kart". */
  within: `${APP_NAME}'teki`,
} as const;

/**
 * What the connection of an outside AI (MCP) is called: the server's name, and
 * what the setup steps tell the student to type. Not the app's new name: the
 * connections already made carry this one, and an AI finds its tools and its
 * standing instructions by it.
 */
export const AI_CONNECTION_NAME = 'Tekrar';
