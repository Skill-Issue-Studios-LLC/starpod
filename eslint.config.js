import js from '@eslint/js';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import eslintPluginAstro from 'eslint-plugin-astro';
import globals from 'globals';

import starpod from './eslint-rules/index.js';

const TYPESCRIPT = ['**/*.ts', '**/*.tsx', '**/*.mts'];
const NOT_SHIPPED = [
  'tests/**',
  'apps/starpod.dev/{tests,e2e,e2e-staging}/**',
  'apps/demo-video/**'
];
// Debt from before the rule: a stalled request here leaves its button waiting
// for as long as the browser does.
const REQUESTS_WITHOUT_DEADLINES = [
  'apps/starpod.dev/src/components/domain/api.ts',
  'apps/starpod.dev/src/components/onboarding/Onboarding.tsx',
  'apps/starpod.dev/src/components/settings/PlanSection.tsx',
  'apps/starpod.dev/src/components/settings/autosave.ts',
  'apps/starpod.dev/src/components/settings/builds.ts'
];

export default [
  {
    ...js.configs.recommended,
    // `astro check` covers TypeScript files, but not these rules in an .astro
    // file's scripts, which ESLint names `<file>.astro/<n>.ts`.
    ignores: [...TYPESCRIPT, '!**/*.astro/*.ts']
  },
  ...eslintPluginAstro.configs.recommended,
  {
    ignores: [
      '.claude/**',
      '**/.astro/**',
      '**/.vercel/**',
      '**/.data/**',
      '**/dist/**',
      'node_modules/**',
      'tests/fixture-site/feed/files/**'
    ]
  },
  {
    languageOptions: {
      globals: {
        ...globals.browser
      }
    },
    rules: {
      // override/add rules settings here, such as:
      // "astro/no-set-html-directive": "error"
    }
  },
  {
    // The fixture site's feed host, its launcher and the demo video's capture
    // scripts run in Node.
    files: ['tests/fixture-site/feed/*.mjs', 'apps/demo-video/capture/*.mjs'],
    languageOptions: { globals: { ...globals.node } }
  },
  {
    files: TYPESCRIPT,
    ignores: ['**/*.astro/*.ts'],
    languageOptions: { parser: tsParser }
  },
  {
    // These read types. Lint's cache misses a change made in another file's
    // types; CI has no cache.
    files: TYPESCRIPT,
    ignores: ['**/*.astro/*.ts', 'packages/starpod/cli/template/**'],
    languageOptions: {
      parserOptions: {
        // TypeScript's `**` passes over a folder whose name starts with a dot.
        projectService: { allowDefaultProject: ['packages/starpod/src/pages/.well-known/*.ts'] },
        tsconfigRootDir: import.meta.dirname
      }
    },
    plugins: { '@typescript-eslint': tsPlugin },
    rules: {
      '@typescript-eslint/no-floating-promises': [
        'error',
        // `act` is done when it returns, unless its callback is async.
        { allowForKnownSafeCalls: [{ from: 'package', name: 'act', package: 'preact' }] }
      ],
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ExpressionStatement > CallExpression[callee.name="act"] > :function[async=true]',
          message: 'Await `act` when its callback is async, or the test goes on before it is done.'
        }
      ]
    }
  },
  {
    files: ['**/*.{js,mjs,ts,tsx,mts,astro}'],
    ignores: NOT_SHIPPED,
    plugins: { starpod },
    rules: {
      'starpod/fetch-signal': 'error',
      'starpod/owned-parts': 'error'
    }
  },
  {
    files: REQUESTS_WITHOUT_DEADLINES,
    rules: { 'starpod/fetch-signal': 'off' }
  }
];
