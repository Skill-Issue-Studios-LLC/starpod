import js from '@eslint/js';
import eslintPluginAstro from 'eslint-plugin-astro';
import globals from 'globals';

export default [
  js.configs.recommended,
  ...eslintPluginAstro.configs.recommended,
  {
    ignores: ['**/.astro/**', '**/.vercel/**', '**/.data/**', '**/dist/**', 'node_modules/**']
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
  }
];
