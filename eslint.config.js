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
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      boundaries,
    },
    settings: {
      'boundaries/include': ['src/**/*'],
      'boundaries/elements': [
        { type: 'app', pattern: 'src/app/**/*', mode: 'full' },
        { type: 'core', pattern: 'src/core/**/*', mode: 'full' },
        { type: 'shared', pattern: 'src/shared/**/*', mode: 'full' },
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
      ],
      'import/resolver': {
        typescript: {
          alwaysTryTypes: true,
        },
      },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Strict Architectural Isolation Rules:
      // 1. `shared` is pure — cannot depend on `core`, `features`, or `app`.
      // 2. `core` is the IDE kernel — cannot depend on `features` or `app`.
      // 3. `features/<A>` can ONLY import `shared`, `core`, and its own internals —
      //    NEVER another feature (`features/<B>`).
      // 4. Only `app` (the composition root) may import `feature-public` (`features/*/index.ts`).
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
              from: 'core',
              allow: ['shared', 'core'],
            },
            {
              from: ['feature-public', 'feature-internal'],
              allow: [
                'shared',
                'core',
                ['feature-internal', { featureName: '${from.featureName}' }],
                ['feature-public', { featureName: '${from.featureName}' }],
              ],
            },
            {
              from: 'app',
              allow: ['shared', 'core', 'app', 'feature-public'],
            },
          ],
        },
      ],
    },
  },
);
