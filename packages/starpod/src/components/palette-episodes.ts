import type { Episode } from '../lib/rss';
import { loadFile } from './load-file';
import type { PalettePerson } from './SearchDialog';

export type PaletteEpisode = Pick<
  Episode,
  | 'id'
  | 'title'
  | 'description'
  | 'episodeNumber'
  | 'episodeSlug'
  | 'episodeThumbnail'
> & {
  people: Array<string>;
};

export const loadPaletteEpisodes = () =>
  loadFile<PaletteEpisode>('/api/palette.json');

/** The palette's people, most on the show first. */
export const loadPalettePeople = () =>
  loadFile<PalettePerson>('/api/palette-people.json');
