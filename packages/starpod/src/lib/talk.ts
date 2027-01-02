import type { TranscriptCue } from './cues';

export interface Talk {
  /** How much they say, in characters. */
  chars: number;
  /** When they are first heard, in seconds. */
  first: number;
  voice?: number;
}

export function talkOf(cues: Array<TranscriptCue>): Map<string, Talk> {
  const talk = new Map<string, Talk>();
  for (const cue of cues) {
    if (cue.n) {
      const said = talk.get(cue.n) ?? { chars: 0, first: cue.s, voice: cue.v };
      said.chars += cue.t.length;
      talk.set(cue.n, said);
    }
  }
  return talk;
}
