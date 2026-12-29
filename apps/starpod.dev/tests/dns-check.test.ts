import { describe, expect, test } from 'vitest';

import {
  checkRecords,
  dnsProviderOf,
  domainStatus,
  emptyLookup,
  hostOf,
  isCloudflareIp,
  type Observed
} from '../src/lib/dns-check';
import type { DnsRecord } from '../src/server/model';

const apexRecords: DnsRecord[] = [
  { type: 'A', name: '@', value: '76.76.21.21' },
  { type: 'CNAME', name: 'www', value: 'cname.vercel-dns.com' }
];

const observed = (
  hosts: Observed['hosts'],
  nameservers: string[] = []
): Observed => ({
  hosts,
  nameservers
});

test('hostOf reads @, labels and full names against the domain', () => {
  expect(hostOf({ type: 'A', name: '@', value: '' }, 'myshow.fm')).toBe(
    'myshow.fm'
  );
  expect(hostOf({ type: 'CNAME', name: 'www', value: '' }, 'myshow.fm')).toBe(
    'www.myshow.fm'
  );
  expect(
    hostOf({ type: 'CNAME', name: 'podcast', value: '' }, 'podcast.example.com')
  ).toBe('podcast.example.com');
  expect(
    hostOf({ type: 'TXT', name: '_vercel.myshow.fm', value: '' }, 'myshow.fm')
  ).toBe('_vercel.myshow.fm');
});

describe('checkRecords', () => {
  test('marks the records DNS already answers with', () => {
    const { records, issues } = checkRecords(
      'myshow.fm',
      apexRecords,
      observed({
        'myshow.fm': { ...emptyLookup, a: ['76.76.21.21'] },
        'www.myshow.fm': { ...emptyLookup, cname: ['cname.vercel-dns.com.'] }
      })
    );
    expect(records.map((r) => r.found)).toEqual([true, true]);
    expect(issues).toEqual([]);
  });

  test('names an old A record and a leftover AAAA', () => {
    const { records, issues } = checkRecords(
      'myshow.fm',
      apexRecords,
      observed({
        'myshow.fm': {
          ...emptyLookup,
          a: ['198.51.100.7'],
          aaaa: ['2001:db8::7']
        }
      })
    );
    expect(records.map((r) => r.found)).toEqual([false, false]);
    expect(issues).toEqual([
      {
        type: 'stray',
        host: 'myshow.fm',
        recordType: 'A',
        values: ['198.51.100.7']
      },
      { type: 'aaaa', host: 'myshow.fm', values: ['2001:db8::7'] }
    ]);
  });

  test('an old A record is named even beside ours', () => {
    const { records, issues } = checkRecords(
      'myshow.fm',
      [apexRecords[0]],
      observed({ 'myshow.fm': { ...emptyLookup, a: ['76.76.21.21', '203.0.113.1'] } })
    );
    expect(records.map((r) => r.found)).toEqual([true]);
    expect(issues).toEqual([{ type: 'stray', host: 'myshow.fm', recordType: 'A', values: ['203.0.113.1'] }]);
  });

  test('a leftover AAAA is named where a CNAME should be', () => {
    const { issues } = checkRecords(
      'podcast.example.com',
      [{ type: 'CNAME', name: 'podcast', value: 'cname.vercel-dns.com' }],
      observed({ 'podcast.example.com': { ...emptyLookup, aaaa: ['2001:db8::7'] } })
    );
    expect(issues).toEqual([{ type: 'aaaa', host: 'podcast.example.com', values: ['2001:db8::7'] }]);
  });

  test('an apex flattened onto Vercel is not in the way', () => {
    const { issues } = checkRecords(
      'myshow.fm',
      apexRecords,
      observed({ 'myshow.fm': { ...emptyLookup, a: ['216.198.79.1'] } })
    );
    expect(issues).toEqual([]);
  });

  test('a Cloudflare-proxied record asks for the gray cloud', () => {
    const { issues } = checkRecords(
      'myshow.fm',
      apexRecords,
      observed(
        {
          'myshow.fm': { ...emptyLookup, a: ['104.21.48.1'] },
          'www.myshow.fm': { ...emptyLookup, a: ['172.67.140.2'] }
        },
        ['ada.ns.cloudflare.com']
      )
    );
    expect(issues).toEqual([
      { type: 'proxied', host: 'myshow.fm' },
      { type: 'proxied', host: 'www.myshow.fm' }
    ]);
  });

  test('a CNAME pointing at another host is in the way', () => {
    const { issues } = checkRecords(
      'podcast.example.com',
      [{ type: 'CNAME', name: 'podcast', value: 'cname.vercel-dns.com' }],
      observed({
        'podcast.example.com': {
          ...emptyLookup,
          cname: ['old-host.example.net']
        }
      })
    );
    expect(issues).toEqual([
      {
        type: 'stray',
        host: 'podcast.example.com',
        recordType: 'CNAME',
        values: ['old-host.example.net']
      }
    ]);
  });
});

test('isCloudflareIp checks the published ranges', () => {
  expect(isCloudflareIp('104.21.48.1')).toBe(true);
  expect(isCloudflareIp('172.67.0.1')).toBe(true);
  expect(isCloudflareIp('76.76.21.21')).toBe(false);
});

test('dnsProviderOf reads the nameservers', () => {
  expect(dnsProviderOf(['ns01.domaincontrol.com.'])?.name).toBe('GoDaddy');
  expect(dnsProviderOf(['dns1.registrar-servers.com'])?.name).toBe('Namecheap');
  expect(dnsProviderOf(['ada.ns.cloudflare.com'])?.tip).toMatch(/gray cloud/);
  expect(dnsProviderOf(['ns-cloud-a1.googledomains.com'])?.name).toBe(
    'Squarespace'
  );
  expect(dnsProviderOf(['ns1.example.net'])).toBeNull();
});

describe('domainStatus', () => {
  const check = (found: boolean[]) =>
    apexRecords.map((r, i) => ({ ...r, host: 'x', found: found[i] }));

  test('waiting, in plain words', () => {
    expect(
      domainStatus({
        state: 'awaiting_dns',
        records: check([false, false]),
        issues: [],
        provider: null
      })
    ).toMatchObject({
      tone: 'waiting',
      title: 'Waiting for your DNS…',
      detail: expect.stringMatching(/few minutes, sometimes longer/)
    });
  });

  test('counts what it has found', () => {
    expect(
      domainStatus({
        state: 'awaiting_dns',
        records: check([true, false]),
        issues: [],
        provider: null
      }).title
    ).toBe('Found 1 of 2 records — waiting for the rest…');
    expect(
      domainStatus({
        state: 'awaiting_dns',
        records: check([true, true]),
        issues: [],
        provider: null
      }).title
    ).toBe('Records found — turning on HTTPS…');
  });

  test('an issue comes before the count', () => {
    expect(
      domainStatus({
        state: 'awaiting_dns',
        records: check([false, false]),
        issues: [
          {
            type: 'stray',
            host: 'myshow.fm',
            recordType: 'A',
            values: ['1.2.3.4']
          }
        ],
        provider: null
      })
    ).toMatchObject({
      tone: 'action',
      title: 'Found an old record pointing elsewhere — remove it'
    });
  });

  test('live says whether the site is on it yet', () => {
    expect(
      domainStatus({
        state: 'live',
        name: 'myshow.fm',
        canGoLive: true,
        paused: false
      }).title
    ).toBe('Connected — HTTPS is on');
    expect(
      domainStatus({
        state: 'live',
        name: 'myshow.fm',
        canGoLive: false,
        paused: false
      }).title
    ).toBe('Connected — goes live when you start Standard');
    // A paused plan resumes: starting one would be a second subscription.
    expect(
      domainStatus({
        state: 'live',
        name: 'myshow.fm',
        canGoLive: false,
        paused: true
      }).title
    ).toBe('Connected — goes live when you resume Standard');
  });
});
