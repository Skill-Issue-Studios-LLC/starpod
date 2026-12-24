export async function optimizeImage(
  image?: string,
  options?: { height?: number; width?: number }
) {
  return (await optimizeImageSet(image, options))?.src;
}

/**
 * The image at `width`, plus a srcset at `widths` when they are given; the
 * image's own URL, with no srcset, when it couldn't be optimized.
 */
/**
 * The `sizes` for episode art on the home hero and the episode stage: the
 * widest of the hero, the split stage and the full-width stage (no timed
 * transcript, art up to 408px) at every width, so both pick the same file and
 * the hero's art morphs into the stage's without loading again.
 */
export const ART_SIZES =
  '(min-width: 1860px) 22vw, (min-width: 1464px) 410px, (min-width: 1024px) 28vw, 42vw';

export async function optimizeImageSet(
  image?: string,
  options?: { height?: number; width?: number; widths?: Array<number> }
): Promise<{ src: string; srcset?: string } | undefined> {
  // The show's artwork, optimized already, stands in for an episode's.
  if (image?.startsWith('/')) {
    return { src: image };
  }
  if (image) {
    try {
      const { getLoadableImage } = await import('./remote-image');
      const optimizedImage = await getLoadableImage({
        src: image,
        // Vercel's image CDN picks its own format; sharp encodes WebP far
        // faster than AVIF, at build time and in dev.
        format: 'webp',
        height: options?.height ?? 160,
        width: options?.width ?? 160,
        quality: 75,
        ...(options?.widths && { widths: options.widths })
      });

      return {
        src: optimizedImage.src,
        srcset: optimizedImage.srcSet?.attribute || undefined
      };
    } catch {
      return { src: image };
    }
  }
}
