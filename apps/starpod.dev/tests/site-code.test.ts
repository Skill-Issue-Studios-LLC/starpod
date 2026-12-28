import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { afterEach, describe, expect, test, vi } from 'vitest';

import { layOver } from '../../hosted-site/site-code/overlay.mjs';
import { hue, type ShowSettings } from '../src/server/model';
import { githubCode } from '../src/server/platform/github-code';
import { CodeUnavailable } from '../src/server/platform/types';
import { siteFiles } from '../src/server/site/files';

const template = resolve('../hosted-site');
const SHA = 'a'.repeat(40);

const settings: ShowSettings = {
  blurb: 'A show.',
  description: 'About the show.',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: null, hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(70), mode: 'dark' },
  analytics: false
};

const scratch = () => mkdtempSync(join(tmpdir(), 'starpod-code-'));
const write = (root: string, files: Record<string, string>) => {
  for (const [file, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), data);
  }
};

describe('the files a site is built from', () => {
  const files = (code?: { repo: string; sha: string; dependencies: Record<string, string> }) =>
    new Map(siteFiles({ url: 'https://show.starpod.dev', code }, settings, []).map(({ file, data }) => [file, data]));

  test('a show without code gets the template byte for byte', () => {
    const plain = files();
    const written = ['starpod.json', 'cast.json', 'theme.css'];
    expect([...plain.keys()].filter((file) => !written.includes(file)).sort()).toEqual([
      'astro.config.mjs',
      'package.json',
      'preview-bridge.mjs',
      'src/content.config.ts'
    ]);
    for (const [file, data] of plain) {
      if (!written.includes(file)) expect(data).toBe(readFileSync(join(template, file), 'utf8'));
    }
  });

  test('a show with code gets the commit, what lays it over, and its dependencies under the template’s', () => {
    const plain = files();
    const coded = files({ repo: 'ada/site', sha: SHA, dependencies: { astro: '1.0.0', '@polar-sh/astro': '^0.5.0' } });
    expect(JSON.parse(coded.get('site-code/commit.json') as string)).toEqual({ repo: 'ada/site', sha: SHA });
    const pkg = JSON.parse(coded.get('package.json') as string);
    const base = JSON.parse(plain.get('package.json') as string);
    expect(pkg).toEqual({
      ...base,
      scripts: { build: 'node site-code/fetch.mjs && astro build' },
      dependencies: { ...base.dependencies, '@polar-sh/astro': '^0.5.0' }
    });
    // Everything else is what a show without code gets.
    for (const [file, data] of plain) if (file !== 'package.json') expect(coded.get(file)).toBe(data);
    expect([...coded.keys()].filter((file) => !plain.has(file)).sort()).toEqual([
      '.npmrc',
      'site-code/commit.json',
      'site-code/fetch.mjs',
      'site-code/overlay.mjs'
    ]);
  });
});

/** A tar of the entries, for archives git would never write. */
function tar(entries: { path: string; data?: string; link?: string }[]): Buffer {
  return Buffer.concat([
    ...entries.flatMap(({ path, data = '', link }) => {
      const header = Buffer.alloc(512);
      header.write(path, 0);
      header.write(data.length.toString(8).padStart(11, '0'), 124);
      header.write(link === undefined ? '0' : '2', 156);
      header.write(link ?? '', 157);
      return [header, Buffer.concat([Buffer.from(data)], Math.ceil(data.length / 512) * 512)];
    }),
    Buffer.alloc(1024)
  ]);
}

describe('laying the code over the site', () => {
  test('src/ and public/ of a real git archive land; the rest, and what the template has, does not', () => {
    const repo = scratch();
    const long = `src/pages/${'a-long-episode-name-'.repeat(8)}é.md`;
    write(repo, {
      'src/pages/sponsor.astro': '<h1>Sponsor</h1>',
      'src/content.config.ts': 'theirs',
      'src/content.config.mjs': 'theirs',
      'src/kept.ts': 'theirs',
      'public/big.txt': 'x'.repeat(1500),
      'public/empty.txt': '',
      [long]: 'long',
      'astro.config.mjs': 'theirs',
      'package.json': '{}',
      '.env': 'SECRET=1'
    });
    symlinkSync('../public/big.txt', join(repo, 'src/linked.txt'));
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo });
    git('init', '-q');
    git('add', '-A', '-f');
    git('commit', '-qm', 'site', '--no-verify');

    const site = scratch();
    write(site, { 'src/content.config.ts': 'ours', 'src/kept.ts': 'ours', 'package.json': 'ours' });
    expect(layOver(git('archive', '--prefix=site-abc/', 'HEAD'), site)).toBe(5);

    const read = (file: string) => readFileSync(join(site, file), 'utf8');
    expect(read('src/pages/sponsor.astro')).toBe('<h1>Sponsor</h1>');
    expect(read(long)).toBe('long');
    expect(read('public/big.txt')).toBe('x'.repeat(1500));
    expect(read('public/empty.txt')).toBe('');
    expect(read('src/linked.txt')).toBe('x'.repeat(1500));
    expect(read('src/content.config.ts')).toBe('ours');
    expect(read('src/kept.ts')).toBe('ours');
    expect(read('package.json')).toBe('ours');
    for (const file of ['src/content.config.mjs', 'astro.config.mjs', '.env']) expect(existsSync(join(site, file))).toBe(false);
  });

  test.each([
    ['a path that climbs out', [{ path: 'r/src/../../evil', data: 'x' }], /not a safe path/],
    ['an absolute path', [{ path: '/src/evil', data: 'x' }], /not a safe path/],
    ['a symlink out of the site', [{ path: 'r/src/evil', link: '../../evil' }], /outside src/],
    ['a symlink to the site’s own config', [{ path: 'r/src/evil', link: '../starpod.json' }], /outside src/],
    ['a symlink to nothing', [{ path: 'r/src/x', link: '../public/missing' }], /src\/x links to \.\.\/public\/missing, which leads nowhere/],
    ['an absolute symlink', [{ path: 'r/public/evil', link: '/etc/passwd' }], /outside src/],
    [
      'a symlink that leaves through another',
      [
        { path: 'r/public/a.txt', data: 'x' },
        { path: 'r/src/deep/hop', link: '../../public' },
        { path: 'r/src/evil', link: 'deep/hop/../starpod.json' }
      ],
      /outside src/
    ]
  ])('refuses %s', (_, entries, message) => {
    const root = scratch();
    const site = join(root, 'site');
    write(site, { 'starpod.json': '{}', 'src/starpod.json': '{}', 'src/deep/starpod.json': '{}' });
    expect(() => layOver(tar(entries), site)).toThrow(message);
    expect(existsSync(join(root, 'evil'))).toBe(false);
  });

  test('refuses an archive that is cut short', () => {
    const whole = tar([{ path: 'r/src/a.txt', data: 'x'.repeat(600) }]);
    expect(() => layOver(whole.subarray(0, 700), scratch())).toThrow(/cut short/);
  });
});

describe('GitHub', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (respond: (url: string, init?: RequestInit) => Response | Promise<Response>) =>
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => respond(String(url), init)));
  const code = { repo: 'ada/site', branch: 'feature/a#b' };

  test('gives a branch’s latest commit, asked with the token if there is one', async () => {
    const asked: [string, string | null][] = [];
    answer((url, init) => {
      asked.push([url, new Headers(init?.headers).get('authorization')]);
      return Response.json({ object: { sha: SHA } });
    });
    expect(await githubCode('t0ken').headOf(code)).toBe(SHA);
    expect(await githubCode(undefined).headOf(code)).toBe(SHA);
    const url = 'https://api.github.com/repos/ada/site/git/ref/heads/feature/a%23b';
    expect(asked).toEqual([[url, 'Bearer t0ken'], [url, null]]);
  });

  test('says what is wrong when it has no such branch, refuses, answers nonsense or can’t be reached', async () => {
    const failing = async (respond: () => Response | Promise<Response>, message: RegExp) => {
      answer(respond);
      const error = await githubCode(undefined).headOf(code).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CodeUnavailable);
      expect((error as Error).message).toMatch(message);
    };
    await failing(() => new Response('', { status: 404 }), /no public repo ada\/site with a branch named feature/);
    await failing(() => new Response('', { status: 403 }), /it answered 403/);
    await failing(() => Response.json({ object: { sha: '../../evil' } }), /Could not read/);
    await failing(() => Promise.reject(new TypeError('fetch failed')), /fetch failed/);
  });

  test('gives a commit’s dependencies, none without a package.json', async () => {
    answer((url) => {
      expect(url).toBe(`https://raw.githubusercontent.com/ada/site/${SHA}/package.json`);
      return Response.json({ dependencies: { a: '^1.0.0' }, devDependencies: { b: '1' } });
    });
    expect(await githubCode(undefined).dependenciesAt('ada/site', SHA)).toEqual({ a: '^1.0.0' });
    answer(() => new Response('', { status: 404 }));
    expect(await githubCode(undefined).dependenciesAt('ada/site', SHA)).toEqual({});
    answer(() => new Response('', { status: 500 }));
    await expect(githubCode(undefined).dependenciesAt('ada/site', SHA)).rejects.toBeInstanceOf(CodeUnavailable);
  });
});
