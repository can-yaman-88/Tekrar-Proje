// What closing an account has to do with the student's files, kept apart from
// the network so it can be tested.

export interface StoredFile {
  bucket: string;
  path: string;
}

/** Storage removes at most this many files per call. */
export const REMOVE_BATCH = 100;

/** The student's files, bucket by bucket, in batches the Storage API takes. */
export function removalBatches(files: readonly StoredFile[], userId: string, size = REMOVE_BATCH): { bucket: string; paths: string[] }[] {
  const prefix = `${userId}/`;
  const byBucket = new Map<string, string[]>();
  for (const file of files) {
    // Only ever the student's own folder, whatever the listing says.
    if (!file.path.startsWith(prefix)) continue;
    const paths = byBucket.get(file.bucket) ?? [];
    paths.push(file.path);
    byBucket.set(file.bucket, paths);
  }
  const batches: { bucket: string; paths: string[] }[] = [];
  for (const [bucket, paths] of [...byBucket.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    for (let start = 0; start < paths.length; start += size) {
      batches.push({ bucket, paths: paths.slice(start, start + size) });
    }
  }
  return batches;
}

/** Whether the typed address is the account's own, ignoring case and spaces. */
export function sameEmail(accountEmail: string | null | undefined, typed: string): boolean {
  const own = accountEmail?.trim().toLowerCase();
  return !!own && own === typed.trim().toLowerCase();
}
