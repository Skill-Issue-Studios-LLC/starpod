/**
 * The show's own sponsor, from the config's `sponsor`: one of the cast's
 * sponsors, shown across the site rather than on the episodes it paid for.
 * Server-only.
 */
import type { ImageMetadata } from 'astro';
import config from 'virtual:starpod/config';

import type { ShowSponsor } from '../utils/config';
import { getCast } from './cast-source';
import { fitWidth, getLoadableImage, remoteSize } from './remote-image';

export interface SponsorImage {
  src: string;
  srcset?: string;
  width: number;
  height: number;
}

export interface SponsorOnShow {
  id: string;
  name: string;
  /** Its logo, as the cast has it. */
  img: string | null;
  url: string;
  role: string;
  blurb?: string;
  action: string;
  link?: { label: string; href: string };
  inSidebar: boolean;
  inBand: boolean;
  photo?: SponsorImage;
  cutout?: SponsorImage;
}

const files = import.meta.glob<{ default: ImageMetadata }>(
  '/src/img/sponsors/*.{jpeg,jpg,png,webp}'
);

/** Whether a sponsorship still runs: through the whole of its last day, UTC. */
export function isRunning(until: string | undefined, now = new Date()): boolean {
  return !until || now.toISOString().slice(0, 10) <= until;
}

/**
 * An image for the sponsor at up to the widest of `widths`: a file in the
 * site's src/img/sponsors, which must be there, or a URL. Undefined for a URL
 * that doesn't load, so the placement falls back to the logo.
 */
async function imageOf(
  img: string | undefined,
  widths: Array<number>
): Promise<SponsorImage | undefined> {
  if (!img) {
    return undefined;
  }
  const remote = /^https?:\/\//i.test(img);
  const file = remote ? undefined : files[`/src/img/sponsors/${img}`];
  if (!remote && !file) {
    throw new Error(`[starpod] The sponsor's image, ${img}, is not in src/img/sponsors/.`);
  }
  const src = file ? (await file()).default : img;
  const natural = typeof src === 'string' ? await remoteSize(src) : src;
  if (!natural) {
    console.warn(`[starpod] The sponsor's image, ${img}, doesn't load; showing the logo instead.`);
    return undefined;
  }
  if (natural.format === 'svg') {
    throw new Error(`[starpod] The sponsor's image, ${img}, is an SVG; use a JPEG, PNG or WebP.`);
  }
  const size = fitWidth(natural, Math.max(...widths));
  const smaller = widths.filter((width) => width < size.width);
  const image = await getLoadableImage({
    src,
    ...size,
    format: 'webp',
    quality: 75,
    widths: [...smaller, size.width]
  });
  return { ...size, src: image.src, srcset: image.srcSet?.attribute || undefined };
}

export async function resolveShowSponsor(
  chosen: ShowSponsor | undefined
): Promise<SponsorOnShow | undefined> {
  if (!chosen || !isRunning(chosen.until)) {
    return undefined;
  }
  const { sponsors } = await getCast();
  const sponsor = sponsors.find(({ id }) => id === chosen.id);
  if (!sponsor) {
    // tursoCast() gives an empty cast when its database is out of reach, and
    // the site still builds.
    if (!sponsors.length) {
      console.warn(`[starpod] The cast has no sponsors, so ${chosen.id} isn't shown.`);
      return undefined;
    }
    throw new Error(
      `[starpod] sponsor.id is ${chosen.id}, which the cast doesn't have. Its sponsors: ${sponsors.map(({ id }) => id).join(', ')}.`
    );
  }
  const placements = chosen.placements ?? ['sidebar', 'band'];
  const inSidebar = placements.includes('sidebar');
  const inBand = placements.includes('band');
  const [photo, cutout] = await Promise.all([
    inBand ? imageOf(chosen.photo, [640, 960, 1280]) : undefined,
    inSidebar ? imageOf(chosen.cutout, [160]) : undefined
  ]);
  return {
    id: sponsor.id,
    name: sponsor.name,
    img: sponsor.img,
    url: chosen.url ?? sponsor.url,
    role: chosen.role,
    blurb: chosen.blurb,
    action: chosen.action ?? `Visit ${sponsor.name}`,
    link: chosen.link,
    inSidebar,
    inBand,
    photo,
    cutout
  };
}

let showSponsor: Promise<SponsorOnShow | undefined> | undefined;

/** The show's sponsor while its sponsorship runs. Gathered once. */
export function getShowSponsor(): Promise<SponsorOnShow | undefined> {
  showSponsor ??= resolveShowSponsor(config.sponsor);
  return showSponsor;
}
