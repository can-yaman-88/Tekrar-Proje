import { APP_NAME } from '@domain/app-name';
import { paths } from '@shared/config';
import { useDocumentTitle } from '@shared/lib/router';
import { Logo } from '@shared/ui';
import { Link } from 'react-router';
import { PRIVACY_OWNER, PRIVACY_SECTIONS } from './privacy-text';

/** The aydınlatma metni: readable without an account, before signing up. */
export function PrivacyPage() {
  useDocumentTitle('Aydınlatma Metni');
  return (
    <main className="mx-auto min-h-dvh max-w-2xl px-4 py-10 sm:py-14">
      <Link to={paths.home} aria-label={APP_NAME}>
        <Logo />
      </Link>
      <h1 className="mt-8 text-2xl font-semibold tracking-tight text-fg">Kişisel Verilerin İşlenmesine İlişkin Aydınlatma Metni</h1>
      <p className="mt-2 text-sm text-fg-muted">Son güncelleme: {PRIVACY_OWNER.updated}</p>
      <div className="mt-8 space-y-6">
        {PRIVACY_SECTIONS.map((section) => (
          <section key={section.title} className="space-y-3">
            <h2 className="text-lg font-semibold text-fg">{section.title}</h2>
            {section.paragraphs?.map((text) => (
              <p key={text} className="text-sm leading-relaxed text-fg-muted">
                {text}
              </p>
            ))}
            {section.items ? (
              <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-fg-muted">
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
      </div>
    </main>
  );
}
