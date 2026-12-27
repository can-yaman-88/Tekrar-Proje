import { IS_TEST_SITE } from '@shared/config';

/** On the test site, one line on every screen, so nobody takes it for the real one. */
export function TestSiteStrip() {
  if (!IS_TEST_SITE) return null;
  return (
    <p className="shrink-0 bg-warning-muted px-4 py-1.5 text-center text-[13px] font-medium text-warning">
      Deneme sitesi: veriler hayali, istediğini değiştirebilirsin.{' '}
      {/* Put next to the build by the test site's workflow: the made-up student's courses, ready to copy. */}
      <a href={`${import.meta.env.BASE_URL}deneme.html`} target="_blank" rel="noreferrer" className="underline">
        Deneme kâğıdı
      </a>
    </p>
  );
}
