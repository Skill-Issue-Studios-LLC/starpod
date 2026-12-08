// What publishing would change: the draft against what is live, in the
// words the settings page uses for each field.
import type { ShowSettings } from '../server/model';

type Host = ShowSettings['hosts'][number];

const PLATFORMS = [
  ['apple', 'Apple Podcasts link'],
  ['spotify', 'Spotify link'],
  ['youtube', 'YouTube link'],
  ['overcast', 'Overcast link'],
  ['pocketCasts', 'Pocket Casts link']
] as const;

const HOST_FIELDS = [
  ['bio', 'bio'],
  ['img', 'photo'],
  ['website', 'website'],
  ['twitter', 'X link'],
  ['github', 'GitHub link']
] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function hostChanges(before: Host[], after: Host[]): string[] {
  const named = (hosts: Host[]) => new Map(hosts.map((host) => [host.name, host]));
  const was = named(before);
  const now = named(after);
  const out: string[] = [];
  for (const host of after) {
    const old = was.get(host.name);
    if (!old) {
      out.push(`Added ${host.name || 'a host'}`);
      continue;
    }
    for (const [key, label] of HOST_FIELDS) {
      if (!same(old[key], host[key])) out.push(`${host.name}’s ${label}`);
    }
  }
  for (const host of before) {
    if (!now.has(host.name)) out.push(`Removed ${host.name || 'a host'}`);
  }
  const kept = (hosts: Host[], other: Map<string, Host>) =>
    hosts.filter((host) => other.has(host.name)).map((host) => host.name);
  if (!same(kept(before, now), kept(after, was))) out.push('Order of hosts');
  return out;
}

/** Each change from `before` to `after`, as a short label. */
export function changes(before: ShowSettings, after: ShowSettings): string[] {
  const out: string[] = [];
  if (before.blurb !== after.blurb) out.push('Tagline');
  if (before.description !== after.description) out.push('Description');
  if (before.theme.accent !== after.theme.accent) out.push('Accent colour');
  if (before.theme.mode !== after.theme.mode) out.push('Light or dark');
  for (const [key, label] of PLATFORMS) {
    if (!same(before.platforms[key], after.platforms[key])) out.push(label);
  }
  out.push(...hostChanges(before.hosts, after.hosts));
  if (!same(before.links ?? [], after.links ?? [])) out.push('Navigation links');
  if (before.indexable !== after.indexable) out.push('Search engine indexing');
  if (before.analytics !== after.analytics) out.push('Analytics');
  if (before.rssFeed !== after.rssFeed) out.push('Feed address');
  return out;
}
