// The Visitors section's numbers: what the API sends and the page shows.

/** The spans the section offers, in its order. */
export const PERIODS = [
  ['7d', '7 days'],
  ['30d', '30 days'],
  ['12mo', '12 months']
] as const;
export type Period = (typeof PERIODS)[number][0];

export const isPeriod = (value: unknown): value is Period => PERIODS.some(([period]) => period === value);

/** Whole UTC days or months, the current one included; `until` is now. */
export type Span = { since: Date; until: Date; by: 'day' | 'month' };

export type Count = { visitors: number; pageviews: number };

/** One bar: its day or month, as the ISO time it starts. */
export type Step = Count & { start: string };

/** Visitors by one thing, such as a country, most first. */
export type Share = { name: string; visitors: number };

export type Visits = {
  by: Span['by'];
  steps: Step[];
  /** Page paths, as the browser asked for them. */
  paths: Share[];
  /** Hosts that linked here; '' when the browser named none. */
  referrers: Share[];
  /** Two-letter codes; '' when unknown. */
  countries: Share[];
};

export function spanOf(period: Period, now: Date): Span {
  const [year, month, day] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()];
  return period === '12mo'
    ? { since: new Date(Date.UTC(year, month - 11, 1)), until: now, by: 'month' }
    : { since: new Date(Date.UTC(year, month, day - (period === '7d' ? 6 : 29))), until: now, by: 'day' };
}

/** A step for every day or month of the span: one the host left out had no visits. */
export function everyStep({ since, until, by }: Span, found: Step[]): Step[] {
  const counted = new Map(found.map((step) => [Date.parse(step.start), step]));
  const steps: Step[] = [];
  const at = new Date(since);
  while (at <= until) {
    const { visitors, pageviews } = counted.get(at.getTime()) ?? { visitors: 0, pageviews: 0 };
    steps.push({ start: at.toISOString(), visitors, pageviews });
    if (by === 'month') at.setUTCMonth(at.getUTCMonth() + 1);
    else at.setUTCDate(at.getUTCDate() + 1);
  }
  return steps;
}

/** Over all the steps. The host counts a visitor once a day, so these add up. */
export const total = (steps: Step[]): Count =>
  steps.reduce(
    (sum, step) => ({ visitors: sum.visitors + step.visitors, pageviews: sum.pageviews + step.pageviews }),
    { visitors: 0, pageviews: 0 }
  );

const decoded = (path: string) => {
  try {
    return decodeURIComponent(path).normalize();
  } catch {
    return path;
  }
};

/** The episodes among the visited pages, most visitors first. */
export function visitedEpisodes<E extends { slug?: string }>(paths: Share[], episodes: readonly E[]) {
  const visitors = new Map<string, number>();
  for (const { name, visitors: count } of paths) {
    const slug = decoded(name).replace(/^\/|\/$/g, '');
    visitors.set(slug, (visitors.get(slug) ?? 0) + count);
  }
  return episodes
    .flatMap((episode) => {
      const count = episode.slug === undefined ? undefined : visitors.get(episode.slug);
      return count ? [{ episode, visitors: count }] : [];
    })
    .toSorted((a, b) => b.visitors - a.visitors);
}
