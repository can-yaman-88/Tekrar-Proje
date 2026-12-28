import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Plugin, searchForWorkspaceRoot } from 'vite';
import { defineConfig } from 'vitest/config';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The Edge Functions' shared folder: contracts, domain rules and the generated database types. */
const SHARED = here('../supabase/functions/_shared');

const { version } = JSON.parse(readFileSync(here('./package.json'), 'utf8')) as { version: string };

/**
 * The commit this build comes from ("fe7edeb"). In a folder that is no checkout, the one
 * scripts/kodu-getir.sh last brought there (`.tekrar-kaynak`); '' when neither says.
 */
function commit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: here('.'), stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    try {
      const brought = readFileSync(here('../.tekrar-kaynak'), 'utf8').split(/\s/)[0] ?? '';
      return /^[0-9a-f]{7,40}$/.test(brought) ? brought : '';
    } catch {
      return '';
    }
  }
}

const build = { version, commit: commit(), builtAt: new Date().toISOString() };

/** /surum.json: which version a site runs, readable without signing in. */
const versionFile = (): Plugin => ({
  name: 'tekrar-surum',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'surum.json', source: `${JSON.stringify(build)}\n` });
  },
});

export default defineConfig({
  // A site that does not sit at its domain's root (the test site on GitHub Pages) names its folder here.
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), tailwindcss(), versionFile()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_COMMIT__: JSON.stringify(build.commit),
    __APP_BUILT_AT__: JSON.stringify(build.builtAt),
  },
  resolve: {
    // Keep in step with `paths` in tsconfig.json.
    alias: {
      '@core': here('./src/core'),
      '@pages': here('./src/pages'),
      '@widgets': here('./src/widgets'),
      '@features': here('./src/features'),
      '@entities': here('./src/entities'),
      '@shared': here('./src/shared'),
      '@contracts': `${SHARED}/contracts`,
      '@domain': `${SHARED}/domain`,
      '@db': `${SHARED}/database.types.ts`,
    },
    // The contracts live outside this package and would otherwise pick up the
    // root package's copy of zod (there for Deno): one copy, ours.
    dedupe: ['zod'],
  },
  server: {
    port: 5173,
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), SHARED] },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rolldownOptions: {
      output: {
        // Libraries change far less often than the app: their own chunks stay cached across deploys.
        codeSplitting: {
          groups: [
            { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/ },
            { name: 'supabase', test: /[\\/]node_modules[\\/]@supabase[\\/]/ },
            { name: 'query', test: /[\\/]node_modules[\\/]@tanstack[\\/]/ },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});
