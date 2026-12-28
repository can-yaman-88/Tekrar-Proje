import {
  GoogleCalendarConnectResponseSchema,
  GoogleCalendarDisconnectResponseSchema,
  GoogleCalendarExchangeResponseSchema,
  GoogleCalendarRunResponseSchema,
  GoogleCalendarStatusSchema,
  type GoogleCalendarDisconnectResponse,
  type GoogleCalendarExchangeResponse,
  type GoogleCalendarRunResponse,
  type GoogleCalendarStatus,
} from '@contracts/gcal.contract';
import { invokeEdgeFunction } from '@shared/api/supabase';

export class GoogleCalendarRepository {
  status(): Promise<GoogleCalendarStatus> {
    return invokeEdgeFunction('google-calendar-sync', { action: 'status' }, GoogleCalendarStatusSchema);
  }

  async connectUrl(redirectUri: string): Promise<string> {
    const { authUrl } = await invokeEdgeFunction(
      'google-calendar-sync',
      { action: 'connect', redirectUri },
      GoogleCalendarConnectResponseSchema,
    );
    return authUrl;
  }

  exchange(code: string, state: string, redirectUri: string): Promise<GoogleCalendarExchangeResponse> {
    return invokeEdgeFunction(
      'google-calendar-sync',
      { action: 'exchange', code, state, redirectUri },
      GoogleCalendarExchangeResponseSchema,
    );
  }

  run(): Promise<GoogleCalendarRunResponse> {
    return invokeEdgeFunction('google-calendar-sync', { action: 'run' }, GoogleCalendarRunResponseSchema);
  }

  setSyncSchedule(syncSchedule: boolean): Promise<GoogleCalendarStatus> {
    return invokeEdgeFunction(
      'google-calendar-sync',
      { action: 'settings', syncSchedule },
      GoogleCalendarStatusSchema,
    );
  }

  disconnect(): Promise<GoogleCalendarDisconnectResponse> {
    return invokeEdgeFunction('google-calendar-sync', { action: 'disconnect' }, GoogleCalendarDisconnectResponseSchema);
  }
}

export const googleCalendarRepository = new GoogleCalendarRepository();
