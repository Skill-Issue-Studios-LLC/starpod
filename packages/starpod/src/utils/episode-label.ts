/**
 * What the site calls an episode, from its `episodeNumber`: digits, "Bonus",
 * or nothing for one the feed doesn't number.
 */
type EpisodeNumber = string | undefined;

/** "Episode 42", "Bonus episode", or undefined for an unnumbered one. */
export function episodeLabel(number: EpisodeNumber): string | undefined {
  if (!number) {
    return undefined;
  }
  return number === 'Bonus' ? 'Bonus episode' : `Episode ${number}`;
}

/** Where space is tight: "Ep 42", "Bonus", or undefined for an unnumbered one. */
export function shortEpisodeLabel(number: EpisodeNumber): string | undefined {
  return number && number !== 'Bonus' ? `Ep ${number}` : number;
}

/** Inside a sentence: "episode 42", "bonus episode", or just "episode". */
export function spokenEpisodeLabel(number: EpisodeNumber): string {
  return (episodeLabel(number) ?? 'Episode').toLowerCase();
}
