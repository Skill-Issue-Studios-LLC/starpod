import { Composition } from 'remotion';
import { AgentsCard, Card, Og, PhoneCard, Square, Thumbnail, type CardProps } from './Cards';
import { Demo, DURATION } from './Demo';

// One frame at the recordings' rate. Remotion's <Still> runs at 1 fps, which
// would put every shot past the end of its recording.
const STILL = { durationInFrames: 1, fps: 30 };
const GALLERY = { ...STILL, width: 1270, height: 760 };

const cards: Record<string, CardProps> = {
  'gallery-1-transcript': { headline: 'The transcript follows along with the video.', shot: 'episode', at: 14.2 },
  'gallery-2-home': { headline: 'Your feed in. A whole site out.', shot: 'home', at: 1 },
  'gallery-3-seek': { headline: 'Click a line. Jump to that moment.', shot: 'episode', at: 8.4 },
  'gallery-4-search': { headline: 'Find any episode or guest.', shot: 'search', at: 3 },
  'gallery-5-theme': { headline: 'Make it look like your show.', shot: 'theme-amber', at: 2 }
};

export const Root = () => (
  <>
    <Composition id="StarpodDemo" component={Demo} durationInFrames={DURATION} fps={30} width={1920} height={1080} />
    {Object.entries(cards).map(([id, props]) => (
      <Composition key={id} id={id} component={Card} defaultProps={props} {...GALLERY} />
    ))}
    <Composition id="gallery-6-phone" component={PhoneCard} {...GALLERY} />
    <Composition id="gallery-7-agents" component={AgentsCard} {...GALLERY} />
    <Composition id="og" component={Og} {...STILL} width={1200} height={630} />
    <Composition id="square" component={Square} {...STILL} width={1080} height={1080} />
    <Composition id="thumbnail" component={Thumbnail} {...STILL} width={240} height={240} />
  </>
);
