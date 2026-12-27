/** The web app's version (package.json), sent with error reports. */
export const APP_VERSION: string = __APP_VERSION__;

/** The commit this build comes from ("fe7edeb"), '' when unknown; the same as the site's /surum.json. */
export const APP_COMMIT: string = __APP_COMMIT__;

/** When this build was made, ISO-8601. */
export const APP_BUILT_AT: string = __APP_BUILT_AT__;

/** The separate site where changes and first users are tried, on made-up data (docs/deneme-sitesi.md). */
export const IS_TEST_SITE: boolean = import.meta.env.VITE_TEST_SITE === '1';

/** Where the app sits under its domain: '' at the root, "/Tekrar-Proje" on GitHub Pages. */
export const BASE_PATH: string = import.meta.env.BASE_URL.replace(/\/+$/, '');

/** An address in the app as another site has to call it back (mail links, OAuth redirects). */
export const absoluteUrl = (path: string): string => `${window.location.origin}${BASE_PATH}${path}`;

/** Reports go to the console instead of the server while developing. */
export const isDevBuild = (): boolean => import.meta.env.DEV;

/** What error reports carry as their platform, next to the phone's `android` / `ios`. */
export const PLATFORM = 'web';

/**
 * Where Tekrar's source code lives. The AGPL asks a server that runs it to
 * offer users the source, so the app links to it.
 */
export const SOURCE_CODE_URL = 'https://github.com/can-yaman-88/Tekrar-Proje';
