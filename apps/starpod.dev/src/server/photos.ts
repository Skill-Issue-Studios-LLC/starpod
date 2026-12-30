// People's photos and sponsors' logos in storage. Built sites link to them
// there, so they stay until their show is deleted.
import type { ImageKind } from './images';
import { platform } from './platform';

const FOLDERS: Record<ImageKind, string> = { photo: 'people', logo: 'logos' };

/** Stores a photo or logo for the show, and answers with its URL. */
export const storeImage = (
  showId: string,
  kind: ImageKind,
  { extension, contentType }: { extension: string; contentType: string },
  bytes: Uint8Array
): Promise<string> =>
  platform.storage.putImage(`${FOLDERS[kind]}/${showId}/${crypto.randomUUID()}.${extension}`, bytes, contentType);

/** The URLs of every photo and logo the show has in storage. */
export async function imagesOf(showId: string): Promise<string[]> {
  const lists = await Promise.all(
    Object.values(FOLDERS).map((folder) => platform.storage.listImages(`${folder}/${showId}/`))
  );
  return lists.flat();
}
