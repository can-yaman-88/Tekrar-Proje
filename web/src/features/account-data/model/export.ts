import { APP_NAME, APP_SLUG } from '@domain/app-name';

/** A student's data, as the file they download. */
export interface DataExport {
  app: string;
  exportedAt: string;
  email: string | null;
  note: string;
  tables: Record<string, unknown[]>;
}

export const EXPORT_NOTE =
  `${APP_NAME} hesabındaki bütün kayıtların. Yüklediğin dosyaların kendisi burada yok; onları Dosyalar sayfasından indirebilirsin.`;

/** Runs `work` over `items`, at most `limit` at a time, keeping their order. */
export async function mapLimited<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/** Leaves out the tables that hold nothing of the student's. */
export function buildExport(email: string | null, exportedAt: Date, tables: readonly (readonly [string, unknown[]])[]): DataExport {
  const filled: Record<string, unknown[]> = {};
  for (const [name, rows] of tables) if (rows.length > 0) filled[name] = rows;
  return { app: APP_NAME, exportedAt: exportedAt.toISOString(), email, note: EXPORT_NOTE, tables: filled };
}

export const exportFileName = (day: string): string => `${APP_SLUG}-verilerim-${day}.json`;
