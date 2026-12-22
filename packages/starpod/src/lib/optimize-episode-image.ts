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
export async function optimizeImageSet(
  image?: string,
  options?: { height?: number; width?: number; widths?: Array<number> }
): Promise<{ src: string; srcset?: string } | undefined> {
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
