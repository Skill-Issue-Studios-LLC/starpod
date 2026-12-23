/**
 * Seconds before each reload that looks for a payment Polar hasn't told us
 * about: about two minutes in all. Polar tries a failed event again for much
 * longer, up to 20 minutes apart, so past that the page stops and says so.
 */
const WAITS = [2.5, 2.5, 2.5, 5, 5, 10, 15, 15, 15, 15, 15, 15];

/** How long to wait after the `look`th look (from 1), or null to stop looking. */
export const nextLookMs = (look: number): number | null => {
  const seconds = WAITS[look - 1];
  return seconds === undefined ? null : seconds * 1000;
};
