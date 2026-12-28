import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import boundaries from 'eslint-plugin-boundaries';

export default tseslint.config(
  {
    ignores: ['dist', 'src-tauri', 'node_modules', 'eslint.config.js'],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      boundaries,
    },
    settings: {
      'boundaries/include': ['src/**/*'],
      'boundaries/elements': [
        { type: 'entry', pattern: 'src/main.tsx', mode: 'full' },
        { type: 'app', pattern: 'src/app/**/*', mode: 'full' },
        { type: 'testing', pattern: 'src/testing/**/*', mode: 'full' },
        { type: 'feature-test', pattern: 'src/features/__tests__/**/*', mode: 'full' },
        {
          type: 'feature-public',
          pattern: 'src/features/*/index.{ts,tsx}',
          capture: ['featureName'],
          mode: 'full',
        },
        {
          type: 'feature-internal',
          pattern: 'src/features/*/**/*',
          capture: ['featureName'],
          mode: 'full',
        },
        { type: 'layout', pattern: 'src/components/layouts/**/*', mode: 'full' },
        { type: 'ui', pattern: 'src/components/{ui,errors}/**/*', mode: 'full' },
        { type: 'core', pattern: 'src/core/**/*', mode: 'full' },
        {
          type: 'shared',
          pattern: 'src/{assets,config,hooks,lib,styles,types,utils}/**/*',
          mode: 'full',
        },
      ],
      'import/resolver': {
        typescript: {
          alwaysTryTypes: true,
          project: './tsconfig.app.json',
        },
      },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Strict Bulletproof React + Zero Cross-Feature Coupling Rules:
      // 1. `shared` & `ui` (atoms/molecules/organisms) are pure — never import `core`, `layout`, `features`, or `app`.
      // 2. `core` & `layout` never import `features` or `app`.
      // 3. `features/<A>` can ONLY import `shared`, `ui`, `core`, and its own internals — NEVER `features/<B>`.
      // 4. Only `app` (composition root) may import `feature-public` (`src/features/*/index.tsx`).
      'boundaries/element-types': [
        'error',
        {
          default: 'disallow',
          rules: [
            {
              from: 'shared',
              allow: ['shared'],
            },
            {
              from: 'ui',
              allow: ['shared', 'ui'],
            },
            {
              from: 'core',
              allow: ['shared', 'core'],
            },
            {
              from: 'layout',
              allow: ['shared', 'ui', 'core', 'layout'],
            },
            {
              from: ['feature-public', 'feature-internal'],
              allow: [
                'shared',
                'ui',
                'core',
                ['feature-internal', { featureName: '${from.featureName}' }],
                ['feature-public', { featureName: '${from.featureName}' }],
              ],
            },
            {
              from: 'app',
              allow: ['shared', 'ui', 'core', 'layout', 'app', 'feature-public'],
            },
            {
              from: 'entry',
              allow: ['shared', 'app'],
            },
            {
              from: ['testing', 'feature-test'],
              allow: [
                'shared',
                'ui',
                'core',
                'layout',
                'app',
                'feature-public',
                'feature-internal',
                'testing',
              ],
            },
          ],
        },
      ],
    },
  },
);
