import { DeleteAccountResponseSchema, type DeleteAccountResponse } from '@contracts/account.contract';
import { invokeEdgeFunction, supabase } from '@shared/api/supabase';
import { fromPostgrestError } from '@shared/lib/errors';
import { z } from 'zod';

const TableListSchema = z.array(z.string());
const RowsSchema = z.array(z.unknown());

/** The tables the student can take with them (migration 20261214020000). */
export async function listExportTables(): Promise<string[]> {
  const { data, error } = await supabase.rpc('export_my_data', {});
  if (error) throw fromPostgrestError(error, 'account.exportTables');
  return TableListSchema.parse(data);
}

/** One table's rows that belong to the student. */
export async function exportTable(table: string): Promise<unknown[]> {
  const { data, error } = await supabase.rpc('export_my_data', { p_table: table });
  if (error) throw fromPostgrestError(error, 'account.exportTable');
  return RowsSchema.parse(data);
}

/** Closes the account for good; the server checks the address again. */
export function deleteAccount(confirmEmail: string): Promise<DeleteAccountResponse> {
  return invokeEdgeFunction('delete-account', { confirmEmail }, DeleteAccountResponseSchema);
}

/** The session is already gone on the server; only this browser's copy is left. */
export async function forgetLocalSession(): Promise<void> {
  await supabase.auth.signOut({ scope: 'local' });
}
