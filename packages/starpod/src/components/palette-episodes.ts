import type { Episode } from '../lib/rss';
import type { PalettePerson } from './SearchDialog';

/** What the search palette matches on and shows of an episode. */
export type PaletteEpisode = Pick<
  Episode,
  | 'id'
  | 'title'
  | 'description'
  | 'episodeNumber'
  | 'episodeSlug'
  | 'episodeThumbnail'
> & {
  /** The names of its hosts and guests. */
  people: Array<string>;
};

const loading = new Map<string, Promise<unknown>>();

/** A palette file, fetched once for the visit when first wanted. */
function load<T>(path: string): Promise<T> {
  let file = loading.get(path);
  if (!file) {
    file = fetch(path)
      .then((res) => {
        if (!res.ok) {
          throw new Error(`${path}: ${res.status}`);
        }
        return res.json();
      })
      .catch((error: unknown) => {
        loading.delete(path);
        throw error;
      });
    loading.set(path, file);
  }
  return file as Promise<T>;
}

/** The palette's episodes. */
export const loadPaletteEpisodes = () =>
  load<PaletteEpisode[]>('/api/palette.json');

/** The palette's people, most on the show first. */
export const loadPalettePeople = () =>
  load<PalettePerson[]>('/api/palette-people.json');
