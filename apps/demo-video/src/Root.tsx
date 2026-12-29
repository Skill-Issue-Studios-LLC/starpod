import { Composition } from 'remotion';

import { Card, Closing, Colors, Cover, Icon, Thumbnail, type CardProps } from './Cards';
import { Film } from './Film';
import { SECONDS } from './length';
import { FPS } from './look';

// Product Hunt's gallery, each a moment of a recording.
const cards: Record<string, CardProps> = {
  studio: { headline: ['Name your show.', 'Get its website.'], source: { clip: 'studio', at: 5.7 } },
  transcript: { headline: ['Every word,', 'as it’s said.'], source: { clip: 'play', at: 7 } },
  search: { headline: ['Search what', 'anyone said.'], source: { clip: 'search', at: 3.4 } },
  dock: { headline: ['Playback', 'never stops.'], source: { clip: 'dock', at: 6.2 } }
};

const still = { durationInFrames: 1, fps: FPS };
/** Product Hunt's gallery, at twice its size. */
const GALLERY = { width: 2540, height: 1520 };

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
    {Object.entries(cards).map(([id, card], i) => (
      <Composition key={id} id={`gallery-${i + 2}-${id}`} component={Card} defaultProps={card} {...still} {...GALLERY} />
    ))}
    <Composition id="gallery-6-colors" component={Colors} {...still} {...GALLERY} />
    <Composition id="gallery-7-closing" component={Closing} {...still} {...GALLERY} />
    <Composition id="og" component={Cover} {...still} width={1200} height={630} />
    <Composition id="square" component={Cover} {...still} width={2160} height={2160} />
    <Composition id="youtube" component={Thumbnail} {...still} width={2560} height={1440} />
    <Composition id="icon" component={Icon} {...still} width={1024} height={1024} />
  </>
);
