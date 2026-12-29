import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

/*
  Documents published before slugs were NFC: "Café" in decomposed letters.
  The site and the publisher must both still know them.
*/

const published = [
  { uri: 'at://did:web:show.example/site.standard.document/abc', value: { path: '/cafe\u0301' } }
];
const publishDocument = vi.fn(async (_input: { path: string }) => ({ uri: 'at://new' }));

vi.mock('@bryanguffey/astro-standard-site', () => ({
  StandardSitePublisher: class {
    publishDocument = publishDocument;
    login = async () => {};
    getDid = () => 'did:web:show.example';
    getAtpAgent = () => ({
      com: { atproto: { repo: { listRecords: async () => ({ data: { records: published } }) } } }
    });
  }
}));
vi.mock('../../starpod.config', () => ({
  default: { rssFeed: 'https://show.example/feed.xml' }
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a document published under a decomposed path', () => {
  it('still verifies its episode’s page', async () => {
    vi.stubEnv('STANDARD_SITE_DID', 'did:web:show.example');
    vi.stubGlobal('fetch', async (url: string | URL) =>
      Response.json(
        String(url).endsWith('did.json')
          ? { service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.example' }] }
          : { records: published }
      )
    );
    const { getDocumentRkeys } = await import('starpod/src/lib/standardSite');
    expect((await getDocumentRkeys()).get('/caf\u00e9')).toBe('abc');
  });

  it('is not published again', async () => {
    const item = (title: string) =>
      `<item><title>${title}</title><description>Notes</description>
      <pubDate>01 Jan 2024 00:00:00 GMT</pubDate><enclosure url="https://show.example/1.mp3"/></item>`;
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          `<rss version="2.0"><channel><title>Show</title>${item('New')}${item('Cafe\u0301')}</channel></rss>`
        )
    );
    for (const name of [
      'ATPROTO_HANDLE',
      'ATPROTO_APP_PASSWORD',
      'STANDARD_SITE_PUBLICATION_RKEY'
    ]) {
      vi.stubEnv(name, 'set');
    }
    vi.stubEnv('STANDARD_SITE_URL', 'https://show.example');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    // The script runs when it is the file Node was started with.
    const [node, , ...rest] = process.argv;
    process.argv = [node!, resolve('scripts/publish-atproto-episodes.ts'), ...rest];
    await import('../../scripts/publish-atproto-episodes');
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith(expect.stringContaining('Published: 1, Skipped: 1'))
    );
    expect(publishDocument.mock.calls.map(([{ path }]) => path)).toEqual(['/new']);
  });
});
