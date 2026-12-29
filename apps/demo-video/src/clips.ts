import chapters from '../public/captures/chapters/clip.json';
import dock from '../public/captures/dock/clip.json';
import filter from '../public/captures/filter/clip.json';
import home from '../public/captures/home/clip.json';
import listen from '../public/captures/listen/clip.json';
import people from '../public/captures/people/clip.json';
import phone from '../public/captures/phone/clip.json';
import play from '../public/captures/play/clip.json';
import search from '../public/captures/search/clip.json';
import studio from '../public/captures/studio/clip.json';
import type { Clip, Recording } from './camera';

const recordings = { chapters, dock, filter, home, listen, people, phone, play, search, studio };

export const clips = Object.fromEntries(
  Object.entries(recordings).map(([name, recording]) => [name, { name, recording: recording as Recording }])
) as Record<keyof typeof recordings, Clip>;
