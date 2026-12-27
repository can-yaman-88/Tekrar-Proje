import {
  CLOSED_SETUP_GUIDE,
  NO_SETUP_FACTS,
  parseSetupFacts,
  parseSetupGuide,
  type SetupFacts,
  type SetupGuideState,
} from '@domain/setup-guide';
import { BaseRepository } from '@shared/api/repository';
import { AppError, fromPostgrestError } from '@shared/lib/errors';

/** Postgres' "undefined column" / PostgREST's "function not found": a database from before 20261214050000. */
const UNDEFINED_COLUMN = '42703';
const UNKNOWN_FUNCTION = 'PGRST202';

export interface SetupGuideRead {
  facts: SetupFacts;
  state: SetupGuideState;
}

/**
 * İlk kurulum: what the student's rows say about each first step
 * (setup_progress()) and what they did with it (profiles.setup_guide).
 * A database from before it reads as an account past it: nothing shows.
 */
export class SetupGuideRepository extends BaseRepository {
  async get(): Promise<SetupGuideRead> {
    const userId = await this.requireUserId();
    const [facts, row] = await Promise.all([
      this.db.rpc('setup_progress'),
      this.db.from('profiles').select('setup_guide').eq('id', userId).maybeSingle(),
    ]);
    if (row.error?.code === UNDEFINED_COLUMN || facts.error?.code === UNKNOWN_FUNCTION) {
      return { facts: NO_SETUP_FACTS, state: CLOSED_SETUP_GUIDE };
    }
    if (row.error) throw fromPostgrestError(row.error, 'profiles.setupGuide');
    if (facts.error) throw fromPostgrestError(facts.error, 'setup_progress');
    return { facts: parseSetupFacts(facts.data), state: parseSetupGuide(row.data?.setup_guide) };
  }

  async save(state: SetupGuideState): Promise<void> {
    const userId = await this.requireUserId();
    const { error } = await this.db
      .from('profiles')
      .update({ setup_guide: { closedAt: state.closedAt, welcomedAt: state.welcomedAt } })
      .eq('id', userId)
      .select('id')
      .single();
    if (error?.code === UNDEFINED_COLUMN) {
      throw new AppError('validation', 'İlk kurulum için veritabanı güncellemesi gerekiyor (supabase db push).');
    }
    if (error) throw fromPostgrestError(error, 'profiles.saveSetupGuide');
  }
}

export const setupGuideRepository = new SetupGuideRepository();
