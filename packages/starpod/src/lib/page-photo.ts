/**
 * A photo on a config page: an image URL, or a file in the site's
 * src/img/pages/. The build requests the URL wherever it points, as it does
 * every image the config names: a host that takes pages from others has to
 * check it first. Server-only.
 */
import type { ImageMetadata } from 'astro';

import { remoteSize } from './remote-image';

const files = import.meta.glob<ImageMetadata>('/src/img/pages/*.{avif,jpeg,jpg,png,webp}', {
  import: 'default',
  eager: true
});

export type PagePhoto = {
  src: ImageMetadata | string;
  width: number;
  height: number;
  /** An SVG URL is shown as it is: Astro's image service can't convert it. */
  svg: boolean;
};

/** Undefined for a URL that doesn't load, so a dead link can't fail a build. */
export async function pagePhoto(src: string): Promise<PagePhoto | undefined> {
  if (/^https?:\/\//i.test(src)) {
    const size = await remoteSize(src);
    if (!size) {
      console.warn(`[starpod] Left a page's photo out: ${src} did not load.`);
      return undefined;
    }
    const { width, height, format } = size;
    return { src, width, height, svg: format === 'svg' };
  }
  const file = files[`/src/img/pages/${src}`];
  if (!file) {
    throw new Error(
      `[starpod] A page's photo, ${src}, is not in src/img/pages/. Add the file there (.avif, .jpeg, .jpg, .png or .webp), or give an http(s) URL.`
    );
  }
  return { src: file, width: file.width, height: file.height, svg: false };
}
