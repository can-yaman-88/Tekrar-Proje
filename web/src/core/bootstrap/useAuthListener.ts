import { clearAssistantDrafts } from '@entities/assistant';
import { clearAutomationDrafts } from '@entities/automation';
import { useSessionStore } from '@entities/session';
import { clearPendingDebriefs } from '@entities/session-coach';
import { clearCheckinDraft } from '@features/daily-check-in';
import { clearNoteDrafts } from '@features/note-editor';
import { clearDebriefOutbox } from '@features/session-debrief';
import { supabase } from '@shared/api/supabase';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

/** Keeps the session store in step with Supabase Auth, in this tab and when another tab signs in or out. */
export function useAuthListener(): void {
  const setSession = useSessionStore((s) => s.setSession);
  const queryClient = useQueryClient();

  useEffect(() => {
    let active = true;

    // A storage or network fault must not leave the app on its loading screen:
    // a session that cannot be read is treated as "signed out".
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (active) setSession(data.session);
      })
      .catch((error: unknown) => {
        console.warn('[auth] oturum okunamadı', error);
        if (active) setSession(null);
      });

    // Only synchronous work in here: awaiting another auth call inside this
    // callback deadlocks supabase-js.
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      // Never leak one account's data — or its half-written report — into the
      // next one in this browser.
      if (event === 'SIGNED_OUT') {
        queryClient.clear();
        clearCheckinDraft();
        clearAssistantDrafts();
        clearAutomationDrafts();
        clearPendingDebriefs();
        clearDebriefOutbox();
        clearNoteDrafts();
      }
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [setSession, queryClient]);
}
