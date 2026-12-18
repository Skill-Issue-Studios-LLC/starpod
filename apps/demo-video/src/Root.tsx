import { Composition } from 'remotion';
import { Demo, DURATION } from './Demo';

export const Root = () => (
  <Composition id="StarpodDemo" component={Demo} durationInFrames={DURATION} fps={30} width={1920} height={1080} />
);
