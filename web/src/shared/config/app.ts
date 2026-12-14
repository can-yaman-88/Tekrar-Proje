/** The web app's version (package.json), sent with error reports. */
export const APP_VERSION: string = __APP_VERSION__;

/** Reports go to the console instead of the server while developing. */
export const isDevBuild = (): boolean => import.meta.env.DEV;

/** What error reports carry as their platform, next to the phone's `android` / `ios`. */
export const PLATFORM = 'web';

/**
 * Where Tekrar's source code lives. The AGPL asks a server that runs it to
 * offer users the source, so the app links to it.
 */
export const SOURCE_CODE_URL = 'https://github.com/can-yaman-88/Tekrar-Proje';
