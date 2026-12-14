import { supabase } from '@shared/api/supabase';
import { fromPostgrestError } from '@shared/lib/errors';

/** Sends one "Bir şey mi ters gitti?" note in the student's own name (migration 20261214040000). */
export async function sendFeedback(message: string, page: string): Promise<void> {
  const { error } = await supabase.from('feedback').insert({ message, page });
  if (error) throw fromPostgrestError(error, 'feedback.send');
}
