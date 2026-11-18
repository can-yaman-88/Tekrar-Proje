import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMutation } from '@tanstack/react-query';
import { signOut } from '../data/auth.api';

/** The auth listener clears the cache on SIGNED_OUT and the route guard sends the student to sign in. */
export function useSignOut() {
  return useMutation({
    networkMode: 'always',
    mutationFn: signOut,
    onError: (error) => showToast(describeError(error).message, 'danger'),
  });
}
