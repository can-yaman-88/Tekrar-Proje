/**
 * localStorage that never throws: private windows, full quotas and blocked
 * site data all read as "nothing stored". Only per-browser conveniences live
 * here (theme, a collapsed sidebar) — never the student's data, which the
 * server owns.
 */
export const localStore = {
  get<T>(key: string, fallback: T, isValid: (value: unknown) => value is T): T {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return fallback;
      const value: unknown = JSON.parse(raw);
      return isValid(value) ? value : fallback;
    } catch {
      return fallback;
    }
  },

  set(key: string, value: unknown): void {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Nothing to do: the setting lasts for this visit only.
    }
  },

  remove(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // As above.
    }
  },
};

export const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
export const isRecordOfNumbers = (value: unknown): value is Record<string, number> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((v) => typeof v === 'number');

/**
 * The same never-throwing localStorage, in the raw string shape that state
 * libraries (zustand's persist) expect.
 */
export const safeStringStorage = {
  getItem(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // The value lasts for this visit only.
    }
  },
  removeItem(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // As above.
    }
  },
};
