import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import reactHooks from 'eslint-plugin-react-hooks';
import { reactRefresh } from 'eslint-plugin-react-refresh';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';

/** Layer boundaries are drawn from the repository root, so the Edge Functions' contracts are a layer too. */
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

// Feature-Sliced Design: a layer may only import from layers below it.
const LAYERS = ['routes', 'core', 'pages', 'widgets', 'features', 'entities', 'shared', 'contracts'];
const below = (layer) => LAYERS.slice(LAYERS.indexOf(layer) + 1);

export default defineConfig([
  { ignores: ['dist/**', 'coverage/**'] },
  js.configs.recommended,
  tseslint.configs.strict,
  reactHooks.configs.flat['recommended-latest'],
  reactRefresh.configs.vite(),
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { boundaries },
    settings: {
      'import/resolver': { typescript: { project: fileURLToPath(new URL('./tsconfig.json', import.meta.url)) } },
      'boundaries/root-path': REPO_ROOT,
      'boundaries/elements': [
        { type: 'routes', pattern: 'web/src/app' },
        { type: 'core', pattern: 'web/src/core' },
        { type: 'pages', pattern: 'web/src/pages/*', capture: ['slice'] },
        { type: 'widgets', pattern: 'web/src/widgets/*', capture: ['slice'] },
        { type: 'features', pattern: 'web/src/features/*', capture: ['slice'] },
        { type: 'entities', pattern: 'web/src/entities/*', capture: ['slice'] },
        { type: 'shared', pattern: 'web/src/shared' },
        { type: 'contracts', pattern: 'supabase/functions/_shared' },
      ],
    },
    rules: {
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: [
            ...LAYERS.map((layer) => ({
              from: { element: { type: layer } },
              allow: { to: { element: { types: { anyOf: below(layer) } } } },
            })),
            // Entities may reference the shared `course` entity (CourseRef).
            {
              from: { element: { type: 'entities' } },
              allow: { to: { element: { type: 'entities', captured: { slice: 'course' } } } },
            },
            // And the profile, for what the student turned off (useHiddenModules).
            {
              from: { element: { type: 'entities' } },
              allow: { to: { element: { type: 'entities', captured: { slice: 'profile' } } } },
            },
          ],
        },
      ],
      // Slices are consumed only through their public API (index.ts).
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@pages/*/*', '@widgets/*/*', '@features/*/*', '@entities/*/*'],
              message: 'Import from the slice public API (index.ts), not its internals.',
            },
          ],
        },
      ],
    },
  },
  {
    // Test files may reach into the module they test.
    files: ['src/**/*.test.{ts,tsx}'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    files: ['vite.config.ts', 'eslint.config.js', 'scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
]);
