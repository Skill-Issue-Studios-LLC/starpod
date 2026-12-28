// Fills a show's draft with the people and sponsors of a Starpod cast file,
// for moving a site onto Studio (PLATFORM.md, "Moving a site onto Studio"):
//
//   pnpm exec tsx scripts/import-cast.ts <cast.json> <slug> <images> [--apply]
//
// <images> is a folder or web address with people/ and sponsors/ in it, as a
// Starpod site's src/img has. Prints what would change; only --apply uploads
// the pictures and saves the draft. It never publishes.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { CastSchema } from 'starpod/cast';
import { getAllEpisodes } from 'starpod/src/lib/rss.ts';
import * as v from 'valibot';

import { sameSettings } from '../src/lib/same-settings';
import type { EpisodeId, Person, Sponsor } from '../src/server/cast';
import { getShow, getShowBySlug, saveDraft } from '../src/server/db/store';
import { fetchEpisodes } from '../src/server/feed';
import { checkImage, type ImageKind } from '../src/server/images';
import { platform } from '../src/server/platform';
import { fetchPublic } from '../src/server/public-fetch';
import { planImport } from './import-cast-plan';

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { apply: { type: 'boolean' } } });
const [castFile, slug, images] = positionals;
if (!images) stop('Usage: pnpm exec tsx scripts/import-cast.ts <cast.json> <slug> <images> [--apply]');

const database = process.env.TURSO_DATABASE_URL ?? 'file:.data/dev.db';
const blob = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
// The fake storage would put every picture in a real show's row.
if (values.apply && !database.startsWith('file:') && !blob) stop('Set BLOB_READ_WRITE_TOKEN too, to store the pictures.');

const cast = v.parse(CastSchema, JSON.parse(await readFile(castFile, 'utf8')));
const show = (await getShowBySlug(slug)) ?? stop(`No show at ${slug} in ${database}.`);
const { rssFeed } = show.draft;
const slugs = new Map(
  (await getAllEpisodes({ rssFeed } as Parameters<typeof getAllEpisodes>[0])).map((e) => [e.id, e.episodeSlug])
);
const episodes = (await fetchEpisodes(rssFeed)).map((episode) => ({ ...episode, slug: slugs.get(episode.id) ?? '' }));
const { draft, pictures, notes } = planImport(show, cast, episodes);

const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp'
};

// A Starpod site draws an SVG logo inline, in its own ink. Studio's sites load
// it as an image, which their styles can't reach, so the color goes in with it:
// `--on-media-ink`, in packages/starpod/src/styles/tokens.css.
const inked = (svg: string) =>
  /class="[^"]*\bfill-ink\b/.test(svg)
    ? svg.replace(/<svg\b[^>]*>/i, (root) => `${root}<style>.fill-ink{fill:oklch(20% 0.04 285)}</style>`)
    : svg;

/** The picture's bytes, and its type: by its name, since a raw file host may serve an SVG as text. */
async function readPicture(kind: ImageKind, img: string): Promise<{ bytes: Uint8Array; type: string }> {
  const path = `${kind === 'logo' ? 'sponsors' : 'people'}/${img}`;
  const url = [img, `${images.replace(/\/$/, '')}/${path}`].find((source) => /^https?:/.test(source));
  if (!url) return { bytes: await readFile(join(images, path)), type: TYPES[extname(img).toLowerCase()] ?? '' };
  const response = await fetchPublic(url, { timeout: 15_000, maxBytes: 10 * 1024 * 1024 });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const type = TYPES[extname(new URL(url).pathname).toLowerCase()] ?? response.headers.get('content-type') ?? '';
  return { bytes: new Uint8Array(await response.arrayBuffer()), type };
}

// Read and checked before anything is written, so the plan names the ones that won't do.
const ready = new Map<string, { bytes: Uint8Array; extension: string; contentType: string }>();
for (const { kind, id, img } of pictures) {
  try {
    const { bytes: read, type } = await readPicture(kind, img);
    const bytes = type === 'image/svg+xml' ? new TextEncoder().encode(inked(new TextDecoder().decode(read))) : read;
    const checked = checkImage(kind, type, bytes);
    if (!checked.ok) throw new Error(checked.problem);
    ready.set(`${kind}/${id}`, { bytes, ...checked });
  } catch (error) {
    notes.push(`No ${kind} for ${id}, ${img}: ${error instanceof Error ? error.message : error}`);
  }
}

const named = (ids: EpisodeId[]) =>
  episodes.flatMap((e) => (ids.includes(e.id) ? [e.number ?? `“${e.title}”`] : [])).join(', ');
const picture = (kind: ImageKind, id: string, url: string | null, after: boolean) =>
  after && ready.has(`${kind}/${id}`)
    ? `upload ${pictures.find((p) => p.kind === kind && p.id === id)?.img}`
    : url?.slice(0, 100);
const fields = (all: Record<string, string | undefined>) =>
  Object.entries(all).flatMap(([name, value]) => (value ? [`${name}: ${value}`] : [])).join('; ');

function describePerson({ id, name, hosting, exceptions, ...person }: Person, after: boolean): string {
  const on = (role: string) => named(Object.keys(exceptions).filter((episode) => exceptions[episode] === role));
  return `${name} (${id}) ${fields({
    hosts: hosting && `${hosting.from ? named([hosting.from]) : 'the first'} to ${hosting.until ? named([hosting.until]) : 'now'}`,
    'also hosts': on('host'),
    'guest on': on('guest'),
    'not on': on('absent'),
    bio: person.bio,
    website: person.website,
    photo: picture('photo', id, person.photo, after)
  })}`;
}

function describeSponsor({ id, name, url, logo, episodes, links = {} }: Sponsor, after: boolean): string {
  return `${name} (${id}) ${fields({
    link: url,
    presents: named(episodes),
    'own links': Object.entries(links).map(([episode, link]) => `${named([episode])} ${link}`).join(', '),
    logo: picture('logo', id, logo, after)
  })}`;
}

/** Prints what is new and what changes, and says whether anything does. */
function report<T>(title: string, before: T[], after: T[], describe: (entry: T, after: boolean) => string) {
  const lines = after.flatMap((entry, i) => {
    // The show's own keep their places, and new ones follow.
    const was = before[i];
    if (!was) return [`+ ${describe(entry, true)}`];
    const [old, now] = [describe(was, false), describe(entry, true)];
    return old === now ? [] : [`- ${old}`, `+ ${now}`];
  });
  console.log(`\n${title}: ${after.length - before.length} new, ${before.length} already there`);
  for (const line of lines) console.log(`  ${line}`);
  return lines.length > 0;
}

console.log(`Show: ${show.feed.title} (${slug}), ${episodes.length} episodes\nDatabase: ${database}`);
console.log(`Pictures: ${blob ? 'Vercel Blob' : 'kept in the draft itself (no BLOB_READ_WRITE_TOKEN)'}`);
const changed = [
  report('People', show.draft.people, draft.people, describePerson),
  report('Sponsors', show.draft.sponsors, draft.sponsors, describeSponsor)
].some(Boolean);
if (notes.length) console.log(`\nLook at these:\n${notes.map((note) => `  ${note}`).join('\n')}`);

if (!changed) {
  console.log('\nNothing to change.');
} else if (!values.apply) {
  console.log('\nNothing was changed. Run it again with --apply to save this to the draft.');
} else {
  const uploaded = new Map<string, string>();
  for (const [key, { bytes, extension, contentType }] of ready) {
    const folder = key.startsWith('logo/') ? 'logos' : 'people';
    const name = `${folder}/${show.id}/${crypto.randomUUID()}.${extension}`;
    uploaded.set(key, await platform.storage.putImage(name, bytes, contentType));
  }
  const next = {
    ...draft,
    people: draft.people.map((p) => ({ ...p, photo: uploaded.get(`photo/${p.id}`) ?? p.photo })),
    sponsors: draft.sponsors.map((s) => ({ ...s, logo: uploaded.get(`logo/${s.id}`) ?? s.logo }))
  };
  const now = await getShow(show.id);
  if (!now || !sameSettings(now.draft, show.draft)) stop('\nSomeone changed the draft meanwhile. Nothing was saved: run it again.');
  const backup = resolve(`.data/${slug}-draft-${Date.now()}.json`);
  await mkdir('.data', { recursive: true });
  await writeFile(backup, JSON.stringify(show.draft, null, 2));
  console.log(`\nThe draft as it was is in ${backup}`);
  if (!(await saveDraft(show.id, show.ownerId, next))) stop('\nThe show changed hands meanwhile. Nothing was saved.');
  console.log(`\nSaved to the draft, with ${uploaded.size} pictures. It isn’t published: look it over in settings and press Publish.`);
}
