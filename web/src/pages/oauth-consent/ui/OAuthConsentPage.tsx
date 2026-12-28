import { APP } from '@domain/app-name';
import { selectUserEmail, useSessionStore } from '@entities/session';
import { supabase } from '@shared/api/supabase';
import { useDocumentTitle } from '@shared/lib/router';
import { Button, Callout, Card, CardBody, Logo, Spinner } from '@shared/ui';
import { CalendarCheck2, FileText, NotebookPen, Plug, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

interface ConsentDetails {
  authorizationId: string;
  clientName: string;
  clientUri: string | null;
  redirectHost: string;
  scopes: string[];
}

type ConsentState =
  | { status: 'loading' }
  | { status: 'ready'; details: ConsentDetails }
  | { status: 'redirecting' }
  | { status: 'error'; message: string };

const WHAT_IT_CAN_DO = [
  { icon: CalendarCheck2, text: 'Derslerini, sınavlarını, görevlerini, konularını ve hata defterini okur.' },
  { icon: SlidersHorizontal, text: 'Asistanın yapabildiği değişiklikleri yapar: plan önizlemesi, görev taşıma, hata defteri — hepsi geri alınabilir.' },
  { icon: FileText, text: `Sınav, çalışma kâğıdı, kart ve Feynman kontrolü hazırlayıp ${APP.of} tuvalinde açar.` },
  { icon: NotebookPen, text: 'Notlarını ve kütüphanendeki dosyaların metnini okur, not ekler.' },
];

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * /oauth/consent — where Supabase Auth's OAuth server sends the student when
 * an outside AI (Claude, ChatGPT…) asks to connect to Tekrar over MCP: who is
 * asking, what it will be able to do, and the choice. Approving sends the
 * browser back to the AI with its authorization code; the AI's every request
 * after that carries the student's own token (RLS and Tekrar's rules apply).
 */
export function OAuthConsentPage() {
  useDocumentTitle('Bağlantı izni');
  const [params] = useSearchParams();
  const authorizationId = params.get('authorization_id');
  const email = useSessionStore(selectUserEmail);
  const [state, setState] = useState<ConsentState>(() =>
    authorizationId
      ? { status: 'loading' }
      : { status: 'error', message: 'Bağlantı isteği eksik: yapay zekâdaki bağlanma adımını yeniden başlat.' },
  );
  const [deciding, setDeciding] = useState<'approve' | 'deny' | null>(null);

  useEffect(() => {
    if (!authorizationId) return;
    let cancelled = false;
    void supabase.auth.oauth.getAuthorizationDetails(authorizationId).then(({ data, error }) => {
      if (cancelled) return;
      if (error || !data) {
        setState({ status: 'error', message: error?.message ? `Bağlantı isteği okunamadı: ${error.message}` : 'Bağlantı isteği bulunamadı ya da süresi doldu.' });
        return;
      }
      // Approved before for the same scopes: straight back to the AI.
      if (!('authorization_id' in data)) {
        setState({ status: 'redirecting' });
        window.location.href = data.redirect_url;
        return;
      }
      setState({
        status: 'ready',
        details: {
          authorizationId: data.authorization_id,
          clientName: data.client.name || 'Bir yapay zekâ',
          clientUri: data.client.uri || null,
          redirectHost: hostOf(data.redirect_uri),
          scopes: data.scope.split(/\s+/).filter(Boolean),
        },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [authorizationId]);

  const decide = async (choice: 'approve' | 'deny', id: string) => {
    setDeciding(choice);
    const call = choice === 'approve' ? supabase.auth.oauth.approveAuthorization : supabase.auth.oauth.denyAuthorization;
    const { data, error } = await call.call(supabase.auth.oauth, id, { skipBrowserRedirect: true });
    if (error || !data) {
      setDeciding(null);
      setState({ status: 'error', message: `Cevap gönderilemedi: ${error?.message ?? 'bilinmeyen bir sorun'}.` });
      return;
    }
    setState({ status: 'redirecting' });
    window.location.href = data.redirect_url;
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-lg space-y-6">
        <Logo />
        <Card>
          <CardBody className="space-y-3 pt-4">
            {state.status === 'loading' || state.status === 'redirecting' ? (
              <p className="flex items-center gap-2 text-sm text-fg-muted">
                <Spinner className="size-4" />
                {state.status === 'loading' ? 'Bağlantı isteği okunuyor…' : 'Yapay zekâya geri dönülüyor…'}
              </p>
            ) : state.status === 'error' ? (
              <Callout tone="danger" title="Bağlanılamadı">
                {state.message}
              </Callout>
            ) : (
              <>
                <div className="flex items-start gap-3">
                  <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-fg-muted">
                    <Plug className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <h1 className="text-lg font-semibold text-fg">{state.details.clientName}, {APP.to} bağlanmak istiyor</h1>
                    <p className="text-sm text-fg-muted">
                      {email ? (
                        <>
                          <span className="font-medium text-fg">{email}</span> hesabınla.
                        </>
                      ) : null}{' '}
                      Onaylarsan {state.details.redirectHost} adresine dönülür.
                    </p>
                  </div>
                </div>
                <ul className="space-y-3">
                  {WHAT_IT_CAN_DO.map(({ icon: Icon, text }) => (
                    <li key={text} className="flex gap-3 text-sm text-fg-muted">
                      <Icon className="mt-0.5 size-4 shrink-0 text-fg-muted" aria-hidden />
                      {text}
                    </li>
                  ))}
                </ul>
                <p className="flex gap-2 rounded-lg bg-surface-muted/60 px-3 py-2 text-xs text-fg-muted">
                  <ShieldCheck className="size-4 shrink-0 text-success" aria-hidden />
                  Tarihleri, puanları ve görevleri yine {APP.of} planlayıcıları yazar. Değişiklik iznini ya da bağlantının kendisini
                  Ayarlar → Gelişmiş → Dış yapay zekâ bağlantıları'ndan istediğin an kapatabilirsin.
                  {state.details.scopes.length > 0 ? ` İstenen kapsam: ${state.details.scopes.join(', ')}.` : ''}
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="ghost" loading={deciding === 'deny'} disabled={deciding !== null} onClick={() => void decide('deny', state.details.authorizationId)}>
                    Reddet
                  </Button>
                  <Button icon={Plug} loading={deciding === 'approve'} disabled={deciding !== null} onClick={() => void decide('approve', state.details.authorizationId)} data-autofocus>
                    İzin ver
                  </Button>
                </div>
              </>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
