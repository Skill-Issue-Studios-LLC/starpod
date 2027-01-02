// @vitest-environment node
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({
  overrideConfig: {
    // The planted files aren't on disk, so no TypeScript project has them.
    languageOptions: { parserOptions: { projectService: false } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'off',
      '@typescript-eslint/no-misused-promises': 'off'
    }
  }
});

async function lint(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return result!.messages.map(({ ruleId, message }) => ({ ruleId, message }));
}

const PAGE = 'packages/starpod/src/pages/planted';
const COMPONENT = 'packages/starpod/src/components/planted';

const everywhere = (
  code: string
): Array<[place: string, file: string, source: string]> => [
  ['.ts', `${PAGE}.ts`, code],
  ['.tsx', `${PAGE}.tsx`, `${code}\nexport const Row = () => <p>Hi</p>;`],
  ['.astro frontmatter', `${PAGE}.astro`, `---\n${code}\n---\n<p>Hi</p>`],
  [
    'an .astro script',
    `${PAGE}.astro`,
    `<p>Hi</p>\n<script>\n${code}\n</script>`
  ]
];

describe('owned-parts', () => {
  const owned = (use: string) => ({
    ruleId: 'starpod/owned-parts',
    message: expect.stringContaining(use)
  });

  it.each(
    everywhere(
      "import { XMLParser } from 'fast-xml-parser';\nexport { XMLParser };"
    )
  )('sees a second feed parser in %s', async (_place, file, code) => {
    expect(await lint(file, code)).toContainEqual(owned('Use parseFeed()'));
  });

  it.each([
    [
      "import { getEpisodeTranscript } from '../lib/episode-cues';",
      'episodeRecord()'
    ],
    [
      "import { creditsOf as credits } from 'starpod/src/lib/people';",
      'episodeRecord()'
    ],
    ["import * as people from '../lib/people.ts';", 'episodeRecord()'],
    ["export { creditsOf } from '../lib/people';", 'episodeRecord()'],
    ["export * from '../lib/people';", 'episodeRecord()'],
    ["const people = import('../lib/people');", 'episodeRecord()'],
    [
      "import { getRssTranscriptText } from '../lib/transcript';",
      'episodeRecord()'
    ],
    ["import { getRssCues } from '../lib/cues';", 'getEpisodeCues()'],
    ["import { cleanTranscript } from '../lib/llms';", 'episodeRecord()'],
    ["await getEntry('transcripts', '42');", 'episodeRecord()'],
    ["import { readFile } from '../components/load-file';", 'loadFile()']
  ])('%s names %s', async (code, use) => {
    expect(await lint(`${PAGE}.ts`, code)).toEqual([owned(use)]);
  });

  it.each([
    "fetch('/api/shelf.json', { signal });",
    'fetch(`/api/cues/${slug}.json`, { signal });',
    "const url = '/api/palette.json';\nwindow.fetch(url, { signal });"
  ])('sends %s to loadFile()', async (code) => {
    expect(await lint(`${COMPONENT}.ts`, code)).toEqual([
      owned('Use loadFile()')
    ]);
  });

  it.each([
    ['a type', "import type { XMLParser } from 'fast-xml-parser';"],
    ['an inline type', "import { type JsonSegment } from '../lib/transcript';"],
    [
      "a module's other functions",
      "import { faceOf, peopleBySlug } from '../lib/people';"
    ],
    ['another collection', "await getEntry('guides', '42');"],
    ["Node's readFile", "import { readFile } from 'node:fs/promises';"],
    [
      "another site's JSON",
      "fetch('https://other.example/api/data.json', { signal });"
    ]
  ])('allows %s', async (_what, code) => {
    expect(await lint(`${PAGE}.ts`, code)).toEqual([]);
  });

  it('allows the owner', async () => {
    const parser = "import { XMLParser } from 'fast-xml-parser';";
    expect(await lint('packages/starpod/src/lib/feed.ts', parser)).toEqual([]);
  });
});

describe('fetch-signal', () => {
  const missing = {
    ruleId: 'starpod/fetch-signal',
    message: expect.stringContaining('No `signal`')
  };

  it.each(everywhere("await fetch('https://feed.example/show.xml');"))(
    'sees a fetch without one in %s',
    async (_place, file, code) => {
      expect(await lint(file, code)).toEqual([missing]);
    }
  );

  it.each([
    "fetch(url, { method: 'POST' });",
    'fetch(url, { signal: undefined });',
    'fetch(url, init);',
    'fetch(url, { ...init });',
    'globalThis.fetch(url);',
    "globalThis['fetch'](url);",
    'const fetch = (path: string) => path;\nglobalThis.fetch(url);',
    "const signal = 'headers';\nfetch(url, { [signal]: {} });",
    'fetch(url, { signal, ...init });'
  ])('reports %s', async (code) => {
    expect(await lint(`${PAGE}.ts`, code)).toEqual([missing]);
  });

  it.each([
    'fetch(url, { signal: AbortSignal.timeout(1000) });',
    'fetch(url, { signal });',
    "fetch(url, { ['signal']: signal });",
    'globalThis[fetch](url);',
    'fetch(url, { ...init, signal } as RequestInit);',
    'const fetch = (path: string) => path;\nfetch(url);'
  ])('allows %s', async (code) => {
    expect(await lint(`${PAGE}.ts`, code)).toEqual([]);
  });

  it('leaves tests alone', async () => {
    expect(
      await lint('tests/unit/planted.test.ts', 'await fetch(url);')
    ).toEqual([]);
  });
});
