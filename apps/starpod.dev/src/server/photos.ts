// People's photos and sponsors' logos in storage. A built site links to
// them there, so one is deleted only once no settings or build that is still
// around uses it.
import { deploymentsOf, getShow } from './db/store';
import type { ImageKind } from './images';
import type { ShowSettings } from './model';
import { platform } from './platform';
import type { StoredImage } from './platform/types';

const FOLDERS: Record<ImageKind, string> = { photo: 'people', logo: 'logos' };

/** How long an upload is left alone: the draft that uses it may not be saved yet. */
export const UNSAVED_MS = 60 * 60_000;

/** The photos and logos the settings use. */
export const imagesIn = ({ people, sponsors }: ShowSettings): string[] =>
  [...people.map((p) => p.photo), ...sponsors.map((s) => s.logo)].filter((url) => url !== null);

/** Stores a photo or logo for the show, and answers with its URL. */
export const storeImage = (
  showId: string,
  kind: ImageKind,
  { extension, contentType }: { extension: string; contentType: string },
  bytes: Uint8Array
): Promise<string> =>
  platform.storage.putImage(`${FOLDERS[kind]}/${showId}/${crypto.randomUUID()}.${extension}`, bytes, contentType);

async function imagesOf(showId: string): Promise<StoredImage[]> {
  const lists = await Promise.all(
    Object.values(FOLDERS).map((folder) => platform.storage.listImages(`${folder}/${showId}/`))
  );
  return lists.flat();
}

export async function deleteImagesOf(showId: string): Promise<void> {
  await platform.storage.deleteImages((await imagesOf(showId)).map((image) => image.url));
}

/**
 * Deletes the show's photos and logos that nothing uses: not its draft, not
 * its published settings, and no build it still has, running or ready.
 * Answers with what is left, or undefined for a show that was deleted.
 */
export async function deleteUnusedImages(showId: string): Promise<StoredImage[] | undefined> {
  const stored = await imagesOf(showId);
  const deployments = (await deploymentsOf(showId)).filter((d) => d.state !== 'error');
  const show = await getShow(showId);
  if (!show) return undefined;
  // A preview still being sent, or from before its images were recorded, may use any of them.
  if (deployments.some((d) => d.target === 'preview' && !d.images)) return stored;
  const used = new Set([
    ...[show.draft, show.published, ...deployments.map((d) => d.publishes?.settings)].flatMap((s) => (s ? imagesIn(s) : [])),
    ...deployments.flatMap((d) => d.images ?? [])
  ]);
  const unused = stored.filter((image) => !used.has(image.url) && Date.now() - image.uploadedAt >= UNSAVED_MS);
  try {
    await platform.storage.deleteImages(unused.map((image) => image.url));
  } catch (error) {
    // The next upload or publish tries again.
    console.error(`[photos] could not delete ${unused.length} unused pictures of ${show.slug}`, error);
    return stored;
  }
  return stored.filter((image) => !unused.includes(image));
}
