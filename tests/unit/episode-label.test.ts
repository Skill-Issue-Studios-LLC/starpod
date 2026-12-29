import { describe, expect, it } from 'vitest';

import {
  episodeLabel,
  shortEpisodeLabel,
  spokenEpisodeLabel
} from 'starpod/src/utils/episode-label';

describe('what an episode is called', () => {
  it.each([
    ['42', 'Episode 42', 'Ep 42', 'episode 42'],
    ['Bonus', 'Bonus episode', 'Bonus', 'bonus episode'],
    [undefined, undefined, undefined, 'episode']
  ])('for the number %s', (number, full, short, spoken) => {
    expect(episodeLabel(number)).toBe(full);
    expect(shortEpisodeLabel(number)).toBe(short);
    expect(spokenEpisodeLabel(number)).toBe(spoken);
  });
});
