import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { searchForWorkspaceRoot } from 'vite';
import { defineConfig } from 'vitest/config';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The Edge Functions' shared folder: contracts, domain rules and the generated database types. */
const SHARED = here('../supabase/functions/_shared');

const { version } = JSON.parse(readFileSync(here('./package.json'), 'utf8')) as { version: string };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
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
    // mobile app's copy of zod from the repository root: one copy, ours.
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
