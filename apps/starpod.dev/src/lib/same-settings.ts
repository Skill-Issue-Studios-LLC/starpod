import type { ShowSettings } from '../server/model';

/** Every field equal, however the keys are ordered: a checkout intent is all or nothing. */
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
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}
