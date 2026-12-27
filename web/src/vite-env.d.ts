/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** "1" on the test site: a strip says so on every screen. */
  readonly VITE_TEST_SITE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** package.json's version, inlined by vite.config.ts. */
declare const __APP_VERSION__: string;
/** The commit the build comes from, seven letters; '' when it was built outside a checkout. */
declare const __APP_COMMIT__: string;
/** When it was built, ISO-8601. */
declare const __APP_BUILT_AT__: string;
