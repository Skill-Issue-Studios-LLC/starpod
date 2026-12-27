// @vitest-environment node
import { once } from 'node:events';
import { mkdtempSync, renameSync } from 'node:fs';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { pushSQLiteSchema } from 'drizzle-kit/api';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { tursoCast } from '@starpod/turso';
import { createDb } from '@starpod/turso/db';
import * as schema from '@starpod/turso/schema';
import loadTursoCast from '../../packages/turso/src/cast';

const root = new URL('file:///site/');

const scratch = () => mkdtempSync(join(tmpdir(), 'starpod-turso-'));

/** A local database file with the schema's tables, seeded. */
async function database() {
  const url = `file:${join(scratch(), 'cast.db')}`;
  const db = createDb(url);
  await (await pushSQLiteSchema(schema, db)).apply();
  await db
    .insert(schema.Episode)
    .values([{ episodeSlug: 'one' }, { episodeSlug: 'two' }]);
  await db.insert(schema.Person).values([
    { id: 'robbie', name: 'Robbie Wagner', img: 'robbie.jpg' },
    { id: 'jane', name: 'Jane Guest' }
  ]);
  await db.insert(schema.HostOrGuest).values([
    { episodeSlug: 'one', personId: 'robbie', isHost: true },
    { episodeSlug: 'one', personId: 'jane', isHost: false }
  ]);
  await db
    .insert(schema.Sponsor)
    .values([
      { id: 'acme', name: 'Acme', url: 'https://acme.test', img: 'acme.svg' }
    ]);
  await db.insert(schema.SponsorForEpisode).values([
    { episodeSlug: 'two', sponsorId: 'acme', url: 'https://acme.test/?ep=two' },
    { episodeSlug: 'one', sponsorId: 'acme' }
  ]);
  return url;
}

/** A server that takes connections and never answers. */
async function listen() {
  const sockets: Array<Socket> = [];
  const asked = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => {});
    socket.on('data', () => asked.add(socket));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return {
    port: (server.address() as AddressInfo).port,
    server,
    asked
  };
}

/** Loads the cast on a clock that runs fast between looks at real I/O. */
async function loadFast(url: string, onRetry?: () => void) {
  vi.stubEnv('ASTRO_DB_REMOTE_URL', url);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let settled = false;
  const load = Promise.resolve(loadTursoCast(undefined, { root })).finally(
    () => (settled = true)
  );
  load.catch(() => {});
  for (let seconds = 0; !settled && seconds < 120; seconds += 0.1) {
    if (warn.mock.calls.length > 0) {
      onRetry?.();
      onRetry = undefined;
    }
    await vi.advanceTimersByTimeAsync(100);
    await pause(1);
  }
  if (!settled) throw new Error('Still loading after two minutes');
  return load;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('tursoCast()', () => {
  it('names its loader, with no options', () => {
    const source = tursoCast();
    expect(source.name).toBe('turso');
    expect(fileURLToPath(source.entrypoint as URL)).toMatch(
      /packages[\\/]turso[\\/]src[\\/]cast\.ts$/
    );
    expect(source.options).toBeUndefined();
  });

  it('reads the cast from the database, keyed by episode slug', async () => {
    vi.stubEnv('ASTRO_DB_REMOTE_URL', await database());
    expect(await loadTursoCast(undefined, { root })).toEqual({
      people: [
        { id: 'robbie', name: 'Robbie Wagner', img: 'robbie.jpg' },
        { id: 'jane', name: 'Jane Guest', img: null }
      ],
      appearances: [
        { episode: 'one', personId: 'robbie', isHost: true },
        { episode: 'one', personId: 'jane', isHost: false }
      ],
      sponsors: [
        { id: 'acme', name: 'Acme', url: 'https://acme.test', img: 'acme.svg' }
      ],
      sponsorships: [
        { episode: 'one', sponsorId: 'acme', url: null },
        { episode: 'two', sponsorId: 'acme', url: 'https://acme.test/?ep=two' }
      ]
    });
  });

  it('fails the build when the database is out of reach three times', async () => {
    await expect(loadFast('file:/nonexistent/dir/cast.db')).rejects.toThrow(
      /Could not read guests and sponsors from the Turso database/
    );
    // One after each of the first two tries.
    expect(console.warn).toHaveBeenCalledTimes(2);
  });

  it('reads a database that comes back between tries', async () => {
    const ready = dirname(fileURLToPath(await database()));
    const away = `${ready}-away`;
    renameSync(ready, away);
    const cast = await loadFast(`file:${join(ready, 'cast.db')}`, () =>
      renameSync(away, ready)
    );
    expect(cast?.people).toHaveLength(2);
  });

  it('gives up on a connection that never answers', async () => {
    const { port, asked } = await listen();
    await expect(loadFast(`http://127.0.0.1:${port}`)).rejects.toThrow(
      /ASTRO_DB_REMOTE_URL: no answer in 15 seconds/
    );
    // No try leaves its request running.
    await vi.waitFor(() =>
      expect([...asked].map((socket) => socket.closed)).toEqual([
        true,
        true,
        true
      ])
    );
  });

  it('gives the code of an error with no message', async () => {
    const { port, server } = await listen();
    await new Promise((resolve) => server.close(resolve));
    // localhost is two addresses, so the refusal is an AggregateError.
    await expect(loadFast(`http://localhost:${port}`)).rejects.toThrow(
      /ASTRO_DB_REMOTE_URL: .*ECONNREFUSED/
    );
  });

  it('fails the build, saying what is missing, when the tables are not there', async () => {
    await expect(
      loadFast(`file:${join(scratch(), 'empty.db')}`)
    ).rejects.toThrow(/no such table: Person/);
  });

  it('warns and gives an empty cast without a database URL', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('ASTRO_DB_REMOTE_URL', '');
    expect((await loadTursoCast(undefined, { root })).people).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/ASTRO_DB_REMOTE_URL is not set/)
    );
  });
});
