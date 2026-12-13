// Fetches a URL someone gave us (a feed, its artwork) without letting it
// reach the server's own network: only http(s), only public addresses, every
// redirect checked the same way, and the body capped as it streams.
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4]
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 127], // unspecified and loopback
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8]
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** The URL is not http(s), or points at a private or reserved address. */
export class NotPublic extends Error {}

/** The body passed the size cap. */
export class TooLarge extends Error {}

function isBlocked(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return blocked.check(mapped, 'ipv4');
  return blocked.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

/** Throws NotPublic unless every address the URL's host resolves to is public. */
export async function assertPublic(url: URL): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new NotPublic(`${url.protocol} addresses aren't fetched`);
  }
  // Local dev and the e2e suite serve feeds from 127.0.0.1. Never in
  // production: assertProductionEnv refuses it.
  if (process.env.FETCH_PRIVATE_ADDRESSES === '1') return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // A name that doesn't resolve is left to fetch, which can't reach it
  // either (and in tests, MSW answers made-up hosts before any socket).
  const addresses = isIP(host)
    ? [host]
    : await lookup(host, { all: true }).then((all) => all.map((a) => a.address), () => []);
  if (addresses.some(isBlocked)) {
    throw new NotPublic(`${url.hostname} is not a public address`);
  }
}

const MAX_REDIRECTS = 5;

/**
 * `fetch` for a URL from outside: the response with its whole body read,
 * at most `maxBytes` of it. Throws NotPublic for a private destination
 * (redirects included) and TooLarge past the cap; network errors and
 * timeouts throw as fetch's do.
 */
export async function fetchPublic(
  input: string,
  { timeout, maxBytes }: { timeout: number; maxBytes: number }
): Promise<Response> {
  const signal = AbortSignal.timeout(timeout);
  let url = new URL(input);
  for (let hop = 0; ; hop++) {
    await assertPublic(url);
    const response = await fetch(url, { signal, redirect: 'manual' });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      if (hop === MAX_REDIRECTS) throw new NotPublic('too many redirects');
      url = new URL(location, url);
      continue;
    }
    return new Response(await readCapped(response, maxBytes), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers
    });
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new TooLarge(`more than ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
