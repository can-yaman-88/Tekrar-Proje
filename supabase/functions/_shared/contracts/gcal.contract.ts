import { z } from 'zod';

// ---------------------------------------------------------------------------
// Google Calendar Sync contract (5.2, KARARLAR #6)
// Separate "Tekrar" calendar created under scope `calendar.app.created`.
// Shared by the `google-calendar-sync` Edge Function and the web Settings card.
// ---------------------------------------------------------------------------

export const GCAL_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
export const GCAL_STATE_PREFIX = 'gcal:';

export const GoogleCalendarRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }),
  z.object({
    action: z.literal('connect'),
    redirectUri: z.url(),
  }),
  z.object({
    action: z.literal('exchange'),
    code: z.string().min(4).max(2000),
    state: z.string().min(8).max(200),
    redirectUri: z.url(),
  }),
  z.object({
    action: z.literal('run'),
  }),
  z.object({
    action: z.literal('settings'),
    syncSchedule: z.boolean(),
  }),
  z.object({
    action: z.literal('disconnect'),
  }),
  z.object({
    action: z.literal('cron'),
    userId: z.uuid(),
  }),
]);
export type GoogleCalendarRequest = z.infer<typeof GoogleCalendarRequestSchema>;

export const GoogleCalendarStatusSchema = z.object({
  connected: z.boolean(),
  hasClient: z.boolean(),
  calendarId: z.string().nullable(),
  calendarName: z.string(),
  syncSchedule: z.boolean(),
  connectedAt: z.string().nullable(),
  dirtyAt: z.string().nullable(),
  lastSyncAt: z.string().nullable(),
  lastError: z.string().nullable(),
  syncedCount: z.number().int().min(0),
});
export type GoogleCalendarStatus = z.infer<typeof GoogleCalendarStatusSchema>;

export const GoogleCalendarConnectResponseSchema = z.object({
  authUrl: z.url(),
  state: z.string(),
});
export type GoogleCalendarConnectResponse = z.infer<typeof GoogleCalendarConnectResponseSchema>;

export const GoogleCalendarRunResponseSchema = z.object({
  synced: z.boolean(),
  created: z.number().int().min(0),
  updated: z.number().int().min(0),
  deleted: z.number().int().min(0),
  unchanged: z.number().int().min(0),
  calendarId: z.string().nullable(),
  lastSyncAt: z.string().nullable(),
  error: z.string().nullable(),
});
export type GoogleCalendarRunResponse = z.infer<typeof GoogleCalendarRunResponseSchema>;

export const GoogleCalendarExchangeResponseSchema = z.object({
  status: GoogleCalendarStatusSchema,
  sync: GoogleCalendarRunResponseSchema,
});
export type GoogleCalendarExchangeResponse = z.infer<typeof GoogleCalendarExchangeResponseSchema>;

export const GoogleCalendarDisconnectResponseSchema = z.object({
  disconnected: z.literal(true),
  /**
   * What became of the permission at Google. Google ends a project's whole
   * permission at once, so while the Gmail radar lives on the same client it is
   * kept. Absent when there was none to give back.
   */
  googleAccess: z.enum(['removed', 'kept_for_gmail', 'unknown']).optional(),
});
export type GoogleCalendarDisconnectResponse = z.infer<typeof GoogleCalendarDisconnectResponseSchema>;
