/**
 * Paths a service-role download may follow (security report R-04).
 *
 * The service role ignores storage policies, and storage-js puts the path into
 * the URL without encoding it: "<A>/../<B>/x.pdf" or "<A>/%2e%2e/<B>/x.pdf"
 * resolves to another student's file, or to another bucket. A path a student
 * could write into a row is only followed when it is plainly theirs: it starts
 * with their own id and has no empty, "." or ".." part, no backslash, no "%"
 * and no control character.
 */
import { HttpError } from './errors.ts';

export function isOwnStoragePath(userId: string, path: string): boolean {
  if (userId.length === 0 || !path.startsWith(`${userId}/`)) return false;
  // deno-lint-ignore no-control-regex
  if (/[\\%\u0000-\u001f\u007f]/.test(path)) return false;
  return path.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

/** Throws not_found (as if the file were missing) unless the path is plainly the student's own. */
export function assertOwnStoragePath(userId: string, path: string): void {
  if (!isOwnStoragePath(userId, path)) {
    console.error(JSON.stringify({ event: 'storage_path_refused' }));
    throw new HttpError('not_found', 'Dosya depoda bulunamadı.');
  }
}
