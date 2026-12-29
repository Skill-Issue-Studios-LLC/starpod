import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
  The lookup of an episode's published document. It never fails a build: what
  it can't read, it names in a warning and leaves out.
*/

const DID = 'did:plc:example';
const PDS = {
  id: '#atproto_pds',
  type: 'AtprotoPersonalDataServer',
  serviceEndpoint: 'https://pds.example'
};
const uri = (rkey: string) => `at://${DID}/site.standard.document/${rkey}`;
const record = (rkey: string, path?: string) => ({
  uri: uri(rkey),
  value: { path }
});

const warn = vi.spyOn(console, 'warn');
const fetched = vi.fn<(url: string) => Promise<Response>>();

/** Looks the documents up, answering each request in turn. */
async function lookUp(...answers: Array<unknown>) {
  for (const answer of answers) {
    fetched.mockImplementationOnce(async () =>
      answer instanceof Response ? answer : Response.json(answer)
    );
  }
  const { getDocumentRkeys } = await import('starpod/src/lib/standardSite');
  return Object.fromEntries(await getDocumentRkeys());
}
const warnings = () => warn.mock.calls.map(([message]) => String(message));

beforeEach(() => {
  // The lookup is kept for the whole build.
  vi.resetModules();
  warn.mockReset();
  fetched.mockReset().mockRejectedValue(new TypeError('fetch failed'));
  vi.stubGlobal('fetch', (url: string | URL) => fetched(String(url)));
  vi.stubEnv('STANDARD_SITE_DID', DID);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('published documents', () => {
  it('are found by path, whatever else the responses hold', async () => {
    expect(
      await lookUp(
        {
          '@context': ['https://www.w3.org/ns/did/v1'],
          id: DID,
          service: [
            // DID documents may list services whose endpoint is no string.
            {
              id: '#other',
              type: ['Other'],
              serviceEndpoint: { uri: 'https://other.example' }
            },
            { ...PDS, extra: true }
          ]
        },
        {
          extra: true,
          records: [
            {
              ...record('a'),
              cid: 'cid',
              value: {
                $type: 'site.standard.document',
                site: 'https://show.example',
                path: '/one',
                title: 'One',
                publishedAt: '2024-01-01T00:00:00.000Z',
                tags: ['podcast']
              }
            }
          ]
        }
      )
    ).toEqual({ '/one': 'a' });
    expect(warnings()).toEqual([]);
  });

  it('are read from every page', async () => {
    expect(
      await lookUp(
        { service: [PDS] },
        { records: [record('a', '/one')], cursor: 'next' },
        { records: [record('b', '/two')], cursor: null }
      )
    ).toEqual({ '/one': 'a', '/two': 'b' });
    expect(
      fetched.mock.calls.map(([url]) => new URL(url).searchParams.get('cursor'))
    ).toEqual([null, null, 'next']);
  });

  it('may have no path, which is no problem', async () => {
    expect(
      await lookUp(
        { service: [PDS] },
        { records: [record('a'), record('b', '/two')] }
      )
    ).toEqual({
      '/two': 'b'
    });
    expect(warnings()).toEqual([]);
  });

  it.each([
    [
      'a path that is no string',
      { uri: uri('bad'), value: { path: 7 } },
      [uri('bad'), 'value.path']
    ],
    ['no value', { uri: uri('bad') }, [uri('bad'), 'value']],
    ['no uri', { value: { path: '/bad' } }, ['records.1 on page 1', 'uri']],
    [
      'a uri without a record key',
      { uri: 'at://x/', value: { path: '/bad' } },
      ['at://x/', '<rkey>']
    ],
    [
      'a uri without a DID',
      { uri: uri('bad').replace(DID, 'not-a-did'), value: { path: '/bad' } },
      ['at://not-a-did/', '<did>']
    ],
    [
      'a uri with half a DID',
      { uri: uri('bad').replace(DID, 'did:plc'), value: { path: '/bad' } },
      ['at://did:plc/', '<did>']
    ],
    ['nothing in it', null, ['records.1 on page 1', 'Object']]
  ])('are kept when another has %s', async (_, bad, named) => {
    expect(
      await lookUp(
        { service: [PDS] },
        { records: [record('a', '/one'), bad, record('b', '/two')] }
      )
    ).toEqual({ '/one': 'a', '/two': 'b' });
    expect(warnings()).toHaveLength(1);
    for (const part of named) expect(warnings()[0]).toContain(part);
  });
});

describe('a lookup that fails leaves every page without a tag, and says why', () => {
  const pds = { service: [PDS] };
  it.each<[string, Array<unknown>, Array<string>]>([
    ['the network is down', [], [`https://plc.directory/${DID} could not be reached`, 'fetch failed']],
    [
      'the DID is unknown',
      [new Response('', { status: 404 })],
      [`STANDARD_SITE_DID is "${DID}"`, `https://plc.directory/${DID} answered 404`]
    ],
    [
      'the DID document is no JSON',
      [new Response('<html>')],
      [`DID document for ${DID}`, 'JSON']
    ],
    ['the DID document is null', [null], [`DID document for ${DID}`, 'Object']],
    [
      'its services are no list',
      [{ service: {} }],
      [`DID document for ${DID}`, 'at service']
    ],
    ['it has no services', [{}], ['lists no server that holds its records']],
    ['it has no PDS', [{ service: [{ id: '#other' }] }], ['lists no server that holds its records']],
    [
      'its PDS has no endpoint',
      [{ service: [{ id: PDS.id }] }],
      ['at serviceEndpoint']
    ],
    [
      'its PDS is no URL',
      [{ service: [{ ...PDS, serviceEndpoint: 'pds' }] }],
      ['Invalid URL', 'at serviceEndpoint']
    ],
    [
      'the PDS refuses',
      [pds, new Response('', { status: 502 })],
      ['https://pds.example answered 502']
    ],
    [
      'the records are missing',
      [pds, {}],
      ['Page 1 of the document records', 'at records']
    ],
    [
      'a later page is malformed',
      [
        pds,
        { records: [record('a', '/one')], cursor: 'next' },
        { records: [], cursor: 7 }
      ],
      ['Page 2 of the document records', 'at cursor']
    ],
    [
      'a page repeats a cursor',
      [
        pds,
        { records: [record('a', '/one')], cursor: 'next' },
        { records: [record('a', '/one')], cursor: 'next' }
      ],
      ['Page 2 of the document records', 'cursor']
    ]
  ])('when %s', async (_, answers, named) => {
    expect(await lookUp(...answers)).toEqual({});
    expect(warnings()).toHaveLength(1);
    for (const part of named) expect(warnings()[0]).toContain(part);
  });

  it('but asks and warns of nothing without a DID', async () => {
    vi.stubEnv('STANDARD_SITE_DID', '');
    expect(await lookUp()).toEqual({});
    expect(fetched).not.toHaveBeenCalled();
    expect(warnings()).toEqual([]);
  });
});
