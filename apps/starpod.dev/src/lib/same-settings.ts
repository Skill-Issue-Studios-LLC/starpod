import type { ShowSettings } from '../server/model';

/**
 * Every field the site is built from equal, however the keys are ordered: a
 * checkout intent is all or nothing. `notGuests` never reaches the site, so
 * turning a suggestion down leaves nothing to publish.
 */
export function sameSettings(a: ShowSettings, b: ShowSettings): boolean {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([, v]) => v !== undefined)
              .toSorted(([x], [y]) => (x < y ? -1 : 1))
              .map(([k, v]) => [k, canonical(v)])
          )
        : value;
  const site = ({ notGuests: _, ...settings }: ShowSettings) => JSON.stringify(canonical(settings));
  return site(a) === site(b);
}
