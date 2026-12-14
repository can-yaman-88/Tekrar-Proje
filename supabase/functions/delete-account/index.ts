// POST /functions/v1/delete-account
//   { confirmEmail: "<the account's own address>" } → { deleted: true, files }
//
// Closes the caller's account for good: their stored files first, then the
// auth user. Every table hangs off profiles with on delete cascade, and the
// profiles_forget_secrets trigger removes the Vault secrets named after them
// (migration 20261214020000_account_data.sql).
import { DeleteAccountRequestSchema, type DeleteAccountResponse } from '../_shared/contracts/account.contract.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { removalBatches, sameEmail } from './plan.ts';

Deno.serve(
  createHandler('delete-account', async (req, { log, identify }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId } = await authenticate(req, env, service);
    identify(userId);
    const { confirmEmail } = DeleteAccountRequestSchema.parse(await readJson(req));

    const { data: account, error: accountError } = await service.auth.admin.getUserById(userId);
    if (accountError || !account.user) throw new HttpError('unauthorized', 'Oturum bulunamadı. Yeniden giriş yap.', { cause: accountError });
    if (!sameEmail(account.user.email, confirmEmail)) {
      throw new HttpError('bad_request', 'Yazdığın e-posta adresi bu hesabınki değil. Hesap silinmedi.');
    }

    const { data: files, error: listError } = await service.rpc('account_storage_objects', { p_user_id: userId });
    if (listError) throw new HttpError('internal', 'Dosyaların listelenemedi; hesap silinmedi. Biraz sonra tekrar dene.', { cause: listError });

    let removed = 0;
    for (const batch of removalBatches(files ?? [], userId)) {
      const { error } = await service.storage.from(batch.bucket).remove(batch.paths);
      if (error) throw new HttpError('internal', 'Dosyaların silinemedi; hesap silinmedi. Biraz sonra tekrar dene.', { cause: error });
      removed += batch.paths.length;
    }

    const { error: deleteError } = await service.auth.admin.deleteUser(userId);
    if (deleteError) {
      throw new HttpError('internal', 'Dosyaların silindi ama hesap silinemedi. Biraz sonra tekrar dene.', { cause: deleteError });
    }

    log.info('account_deleted', { files: removed });
    const body: DeleteAccountResponse = { deleted: true, files: removed };
    return jsonResponse(body);
  }),
);
