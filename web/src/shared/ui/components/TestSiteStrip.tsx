import { IS_TEST_SITE } from '@shared/config';

/** On the test site, one line on every screen, so nobody takes it for the real one. */
export function TestSiteStrip() {
  if (!IS_TEST_SITE) return null;
  return (
    <p className="shrink-0 bg-warning-muted px-4 py-1.5 text-center text-[13px] font-medium text-warning">
      Deneme sitesi: veriler hayali, istediğini değiştirebilirsin.
    </p>
  );
}
