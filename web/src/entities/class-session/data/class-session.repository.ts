import { toCourseRef } from '@entities/course';
import { BaseRepository } from '@shared/api/repository';
import type { TablesUpdate } from '@shared/api/supabase';
import { AppError, fromPostgrestError } from '@shared/lib/errors';
import {
  isWeekday,
  parseScheduleKind,
  toShortTime,
  type ClassSession,
  type ClassSessionException,
  type ClassSessionPatch,
  type NewClassSession,
} from '../domain/class-session';

const SESSION_SELECT =
  'id, course_id, title, kind, weekday, start_time, end_time, location, is_lab, attend, valid_from, valid_until, course:courses!class_sessions_course_fk(id, name, code, color_hex)';
const LEGACY_SESSION_SELECT =
  'id, course_id, weekday, start_time, end_time, location, is_lab, course:courses!class_sessions_course_fk(id, name, code, color_hex)';

export class ClassSessionRepository extends BaseRepository {
  /** The whole timetable, ordered the way it is read: day by day, hour by hour. */
  async list(): Promise<ClassSession[]> {
    const full = await this.db
      .from('class_sessions')
      .select(SESSION_SELECT)
      .order('weekday', { ascending: true })
      .order('start_time', { ascending: true });

    if (full.error?.code === '42703') {
      const legacy = await this.execute(
        'class_sessions.list',
        this.db
          .from('class_sessions')
          .select(LEGACY_SESSION_SELECT)
          .order('weekday', { ascending: true })
          .order('start_time', { ascending: true }),
      );
      return legacy.flatMap((row) =>
        isWeekday(row.weekday)
          ? [
              {
                id: row.id,
                courseId: row.course_id,
                title: null,
                kind: row.is_lab ? ('lab' as const) : ('lecture' as const),
                weekday: row.weekday,
                startTime: toShortTime(row.start_time),
                endTime: toShortTime(row.end_time),
                location: row.location,
                isLab: row.is_lab,
                attend: true,
                validFrom: null,
                validUntil: null,
                course: row.course ? toCourseRef(row.course) : null,
              },
            ]
          : [],
      );
    }

    if (full.error) throw fromPostgrestError(full.error, 'class_sessions.list');

    return full.data.flatMap((row) =>
      isWeekday(row.weekday)
        ? [
            {
              id: row.id,
              courseId: row.course_id,
              title: row.title,
              kind: parseScheduleKind(row.kind, row.is_lab),
              weekday: row.weekday,
              startTime: toShortTime(row.start_time),
              endTime: toShortTime(row.end_time),
              location: row.location,
              isLab: row.is_lab,
              attend: row.attend,
              validFrom: row.valid_from,
              validUntil: row.valid_until,
              course: row.course ? toCourseRef(row.course) : null,
            },
          ]
        : [],
    );
  }

  async create(session: NewClassSession): Promise<void> {
    const userId = await this.requireUserId();
    const kind = session.kind ?? (session.isLab ? 'lab' : 'lecture');
    await this.execute(
      'class_sessions.create',
      this.db
        .from('class_sessions')
        .insert({
          user_id: userId,
          course_id: session.courseId,
          title: session.title?.trim() || null,
          kind,
          weekday: session.weekday,
          start_time: session.startTime,
          end_time: session.endTime,
          location: session.location,
          is_lab: kind === 'lab',
          attend: session.attend ?? true,
          valid_from: session.validFrom ?? null,
          valid_until: session.validUntil ?? null,
        })
        .select('id')
        .single(),
    );
  }

  async update(sessionId: string, patch: ClassSessionPatch): Promise<void> {
    const updateRow: TablesUpdate<'class_sessions'> = {};
    if (patch.courseId !== undefined) updateRow.course_id = patch.courseId;
    if (patch.title !== undefined) updateRow.title = patch.title?.trim() || null;
    if (patch.kind !== undefined) {
      updateRow.kind = patch.kind;
      updateRow.is_lab = patch.kind === 'lab';
    }
    if (patch.weekday !== undefined) updateRow.weekday = patch.weekday;
    if (patch.startTime !== undefined) updateRow.start_time = patch.startTime;
    if (patch.endTime !== undefined) updateRow.end_time = patch.endTime;
    if (patch.location !== undefined) updateRow.location = patch.location?.trim() || null;
    if (patch.attend !== undefined) updateRow.attend = patch.attend;
    if (patch.validFrom !== undefined) updateRow.valid_from = patch.validFrom;
    if (patch.validUntil !== undefined) updateRow.valid_until = patch.validUntil;

    const { error } = await this.db
      .from('class_sessions')
      .update(updateRow)
      .eq('id', sessionId)
      .select('id')
      .single();
    if (error?.code === '42703') {
      throw new AppError('validation', 'Bu güncelleme için veritabanı güncellemesi gerekiyor (supabase db push).');
    }
    if (error) throw fromPostgrestError(error, 'class_sessions.update');
  }

  async remove(sessionId: string): Promise<void> {
    await this.execute(
      'class_sessions.remove',
      this.db.from('class_sessions').delete().eq('id', sessionId).select('id').single(),
    );
  }

  async listExceptions(fromDate: string): Promise<ClassSessionException[]> {
    const { data, error } = await this.db
      .from('class_session_exceptions')
      .select('id, session_id, exception_date, cancelled, note')
      .gte('exception_date', fromDate)
      .order('exception_date', { ascending: true })
      .limit(200);
    if (error?.code === '42P01') return [];
    if (error) throw fromPostgrestError(error, 'class_session_exceptions.list');
    return data.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      exceptionDate: row.exception_date,
      cancelled: row.cancelled,
      note: row.note,
    }));
  }

  async upsertException(input: {
    sessionId: string;
    exceptionDate: string;
    cancelled: boolean;
    note?: string | null;
  }): Promise<void> {
    const userId = await this.requireUserId();
    const { error } = await this.db.from('class_session_exceptions').upsert(
      {
        user_id: userId,
        session_id: input.sessionId,
        exception_date: input.exceptionDate,
        cancelled: input.cancelled,
        note: input.note?.trim() || null,
      },
      { onConflict: 'session_id,exception_date' },
    );
    if (error?.code === '42P01') {
      throw new AppError('validation', 'İstisna kaydı için veritabanı güncellemesi gerekiyor (supabase db push).');
    }
    if (error) throw fromPostgrestError(error, 'class_session_exceptions.upsert');
  }

  async removeException(exceptionId: string): Promise<void> {
    const { error } = await this.db.from('class_session_exceptions').delete().eq('id', exceptionId);
    if (error) throw fromPostgrestError(error, 'class_session_exceptions.remove');
  }
}

export const classSessionRepository = new ClassSessionRepository();
