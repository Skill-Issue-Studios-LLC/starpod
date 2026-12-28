import js from '@eslint/js';
import tsParser from '@typescript-eslint/parser';
import eslintPluginAstro from 'eslint-plugin-astro';
import globals from 'globals';

import starpod from './eslint-rules/index.js';

const TYPESCRIPT = ['**/*.ts', '**/*.tsx', '**/*.mts'];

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
    // What ships. Tests take the parts one at a time, and have their own
    // time limits.
    files: ['**/*.{js,mjs,ts,tsx,mts,astro}'],
    ignores: [
      'tests/**',
      'apps/starpod.dev/{tests,e2e,e2e-staging}/**',
      'apps/demo-video/**'
    ],
    plugins: { starpod },
    rules: {
      'starpod/fetch-signal': 'error',
      'starpod/owned-parts': 'error'
    }
  },
  {
    // Their requests still wait as long as the browser lets them. Take a file
    // off this list once its requests have deadlines.
    files: [
      'apps/starpod.dev/src/components/domain/api.ts',
      'apps/starpod.dev/src/components/onboarding/Onboarding.tsx',
      'apps/starpod.dev/src/components/settings/PlanSection.tsx',
      'apps/starpod.dev/src/components/settings/autosave.ts',
      'apps/starpod.dev/src/components/settings/builds.ts'
    ],
    rules: { 'starpod/fetch-signal': 'off' }
  }
];
