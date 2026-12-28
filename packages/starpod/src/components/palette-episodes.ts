import type { Episode } from '../lib/rss';
import { loadFile } from './load-file';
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

/** The palette's episodes. */
export const loadPaletteEpisodes = () =>
  loadFile<PaletteEpisode[]>('/api/palette.json');

/** The palette's people, most on the show first. */
export const loadPalettePeople = () =>
  loadFile<PalettePerson[]>('/api/palette-people.json');
