import type { LmsLoginType, LmsProbeResponse } from '@contracts/lms.contract';
import { newPassport, normalizeSiteUrl, parseLaunchToken, ssoLaunchUrl } from '@domain/lms';
import { useConnectLms, useLoginLms, useProbeLms } from '@entities/lms';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo, useState } from 'react';

/** How the key is had: the school's password login, its single sign-on, or a key in hand. */
export type LmsMethod = 'password' | 'sso' | 'key';

export const methodFor = (loginType: LmsLoginType): LmsMethod => (loginType === 'app' ? 'password' : 'sso');

export const LOGIN_TYPE_LABEL: Record<LmsLoginType, string> = {
  app: 'kullanıcı adı ve şifreyle giriş',
  browser: 'okulun tek oturum açma sayfasıyla giriş (SSO)',
  embedded: 'okulun tek oturum açma sayfasıyla giriş (SSO)',
};

/**
 * The connection wizard's state: the site first (what it is, how it wants its
 * users in), then one of three ways to the Moodle app's key — all of them
 * ending in lms-sync, which checks the key against the site and keeps it in
 * Vault.
 */
export function useLmsConnect(initialSite: string | null, onConnected?: () => void) {
  const probe = useProbeLms();
  const login = useLoginLms();
  const connect = useConnectLms();
  const [site, setSite] = useState(initialSite ?? '');
  const [found, setFound] = useState<LmsProbeResponse | null>(null);
  const [method, setMethod] = useState<LmsMethod>('password');
  const [passport, setPassport] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');

  // Only the shape is checked here; the server decides what it will connect to (https).
  const siteError =
    site.trim() !== '' && normalizeSiteUrl(site, { allowHttp: true }) === null ? 'Bir web adresi yaz, ör. https://lms.okul.edu.tr' : null;

  const runProbe = useCallback(() => {
    const normalized = normalizeSiteUrl(site, { allowHttp: true });
    if (!normalized) return;
    probe.mutate(normalized, {
      onSuccess: (result) => {
        setFound(result);
        setSite(result.siteUrl);
        setMethod(methodFor(result.loginType));
        setPassport(null);
        setPasted('');
      },
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });
  }, [probe, site]);

  const changeSite = useCallback((value: string) => {
    setSite(value);
    setFound(null);
  }, []);

  const done = useCallback(
    (status: { fullname: string | null; courses: unknown[] }) => {
      showToast(
        `Moodle bağlandı${status.fullname ? `: ${status.fullname}` : ''} · ${status.courses.length} ders. Anahtar şifreli kasada.`,
        'success',
      );
      setPasted('');
      onConnected?.();
    },
    [onConnected],
  );

  const loginWithPassword = useCallback(
    (username: string, password: string, onFinished: () => void) => {
      if (!found) return;
      login.mutate(
        { siteUrl: found.siteUrl, username, password },
        {
          onSuccess: (status) => done(status),
          onError: (error) => showToast(describeError(error).message, 'danger'),
          // The password leaves the form whatever happened.
          onSettled: onFinished,
        },
      );
    },
    [done, found, login],
  );

  /** Opens the school's sign-in in a new tab; it ends on the moodlemobile://token=… link. */
  const openSso = useCallback(
    (oauthId: number | null = null) => {
      if (!found) return;
      const next = passport ?? newPassport();
      setPassport(next);
      window.open(ssoLaunchUrl({ launchUrl: found.launchUrl, passport: next, oauthId }), '_blank', 'noopener,noreferrer');
    },
    [found, passport],
  );

  const parsed = useMemo(() => (pasted.trim() ? parseLaunchToken(pasted) : null), [pasted]);

  const connectWithPasted = useCallback(() => {
    if (!found || !parsed) return;
    connect.mutate(
      { siteUrl: found.siteUrl, token: pasted.trim() },
      { onSuccess: (status) => done(status), onError: (error) => showToast(describeError(error).message, 'danger') },
    );
  }, [connect, done, found, parsed, pasted]);

  return {
    site,
    siteError,
    changeSite,
    runProbe,
    probing: probe.isPending,
    found,
    method,
    setMethod,
    loginWithPassword,
    loggingIn: login.isPending,
    openSso,
    ssoOpened: passport !== null,
    pasted,
    setPasted,
    parsed,
    connectWithPasted,
    connecting: connect.isPending,
  };
}

export type LmsConnectController = ReturnType<typeof useLmsConnect>;
