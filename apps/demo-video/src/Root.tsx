import { Composition } from 'remotion';

import { Card, Closing, Colors, Cover, Icon, type CardProps } from './Cards';
import { Film } from './Film';
import { SECONDS } from './length';
import { FPS } from './look';

// The pictures of the launch, each a moment of a recording.
const cards: Record<string, CardProps> = {
  studio: {
    headline: ['Name your show.', 'Get its website.'],
    source: { clip: 'studio', at: 5.7 },
    view: { x: 700, y: 330, s: 1.5, rx: 14, ry: -20, rz: 4, dx: 180, dy: -84 },
    lens: { sharp: 420, blur: 5, light: 1000 }
  },
  transcript: {
    headline: ['Every word,', 'as it’s said.'],
    source: { clip: 'play', at: 7 },
    view: { x: 1130, y: 390, s: 1.75, rx: 16, ry: 22, rz: -5, dx: 262 },
    lens: { sharp: 560, blur: 6, light: 1250 }
  },
  search: {
    headline: ['Search what', 'anyone said.'],
    source: { clip: 'search', at: 3.4, pointer: true },
    view: { x: 730, y: 250, s: 1.5, rx: 14, ry: 16, rz: -3, dx: 170, dy: -30 },
    lens: { sharp: 440, blur: 7, light: 1100 }
  },
  dock: {
    headline: ['Playback', 'never stops.'],
    source: { clip: 'dock', at: 6.2, pointer: true },
    view: { x: 960, y: 560, s: 1.36, rx: 12, ry: -14, rz: 3, dx: 60 },
    lens: { sharp: 700, blur: 5, light: 1500 }
  },
  // YouTube's: a face, and what the film is about.
  thumbnail: {
    headline: ['This is a', 'podcast website.'],
    source: { clip: 'play', at: 3.4 },
    view: { x: 720, y: 260, s: 1.24, rx: 9, ry: -16, rz: 3, dx: 140, dy: -20 },
    lens: { sharp: 900, blur: 4, light: 1700 }
  },
  archive: {
    headline: ['Every episode,', 'from your feed.'],
    source: { clip: 'home', at: 2.6 },
    view: { x: 830, y: 430, s: 1.3, rx: 42, ry: 0, rz: -14, dy: -60 },
    lens: { sharp: 560, blur: 6, light: 1500 }
  }
};

const still = { durationInFrames: 1, fps: FPS };
/** Product Hunt's gallery, at twice its size. */
const GALLERY = { width: 2540, height: 1520 };
const BETALIST = { width: 1600, height: 1200 };

const at = (prefix: string, size: { width: number; height: number }, from: number, ids: string[]) =>
  ids.map((id, i) => (
    <Composition key={prefix + id} id={`${prefix}-${from + i}-${id}`} component={Card} defaultProps={cards[id]} {...still} {...size} />
  ));

export const Root = () => (
  <>
    <Composition
      id="Film"
      component={Film}
      width={1920}
      height={1080}
      fps={FPS}
      durationInFrames={SECONDS * FPS}
      defaultProps={{ blur: 1 }}
      calculateMetadata={({ props }: { props: { blur: number } }) => ({ fps: FPS * props.blur, durationInFrames: SECONDS * FPS * props.blur })}
    />
    <Composition id="gallery-1-cover" component={Cover} {...still} {...GALLERY} />
    {at('gallery', GALLERY, 2, ['studio', 'transcript', 'search', 'dock'])}
    <Composition id="gallery-6-colors" component={Colors} {...still} {...GALLERY} />
    <Composition id="gallery-7-closing" component={Closing} {...still} {...GALLERY} />
    {at('screenshot', BETALIST, 1, ['studio', 'archive', 'transcript', 'search'])}
    <Composition id="screenshot-5-colors" component={Colors} {...still} {...BETALIST} />
    <Composition id="og" component={Cover} {...still} width={1200} height={630} />
    <Composition id="square" component={Cover} {...still} width={2160} height={2160} />
    <Composition id="youtube" component={Card} defaultProps={cards.thumbnail} {...still} width={2560} height={1440} />
    <Composition id="icon" component={Icon} {...still} width={1024} height={1024} />
  </>
);
