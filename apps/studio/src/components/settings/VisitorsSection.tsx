// Who visits the live site: totals, a bar a day or month, and where they come
// from. The counts are Vercel's; ours to show, not to keep.
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { errorOf } from '../../lib/api-error';
import { PERIODS, total, visitedEpisodes, type Period, type Step, type Visits } from '../../lib/visits';
import type { ShowSettings } from '../../server/model';
import { episodeName, type EpisodeOption } from './episodes';
import type { Update } from './ShowSection';
import { quietButton, Section, Spinner, Toggle } from './ui';

/** The server gives Vercel 10 seconds, and does little else. */
const ANSWERS_MS = 20_000;
const ROWS = 5;

type Answer = { period: Period; visits: Visits | null };

const count = new Intl.NumberFormat('en-US');
const people = (n: number) => `${count.format(n)} ${n === 1 ? 'visitor' : 'visitors'}`;
const views = (n: number) => `${count.format(n)} page ${n === 1 ? 'view' : 'views'}`;

const dayName = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthName = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const stepName = (by: Visits['by'], { start }: Step) => (by === 'month' ? monthName : dayName).format(new Date(start));

const regions = new Intl.DisplayNames('en-US', { type: 'region' });
const countryName = (code: string) => (/^[A-Z]{2}$/.test(code) ? (regions.of(code) ?? code) : 'Unknown');

function Chart({ by, steps }: Pick<Visits, 'by' | 'steps'>) {
  const [at, setAt] = useState<number | null>(null);
  // The busiest step is the chart's scale: its bar is full height, and its count shows until another is pointed at.
  const busiest = steps.reduce((most, step) => (step.visitors > most.visitors ? step : most));
  const shown = at === null ? busiest : steps[at];
  const unit = by === 'month' ? 'Month' : 'Day';
  return (
    <figure>
      <figcaption class="flex min-h-6 flex-wrap items-baseline justify-between gap-x-4 text-[14px] text-muted">
        <span>Visitors by {unit.toLowerCase()}</span>
        <span class="text-soft tabular-nums" data-readout>
          {at === null && 'Busiest, '}
          {stepName(by, shown)}: {people(shown.visitors)}, {views(shown.pageviews)}
        </span>
      </figcaption>
      {/* The table below says the same to a screen reader and a keyboard. */}
      <div aria-hidden="true">
        <div class="mt-3 flex h-40 border-b border-hair-strong" data-bars onPointerLeave={() => setAt(null)}>
          {steps.map((step, i) => (
            // The whole column answers the pointer, so a short bar is as easy to reach.
            <div key={step.start} class="group flex min-w-0 flex-1 items-end px-px" onPointerEnter={() => setAt(i)}>
              <div
                class={`mx-auto w-full max-w-10 rounded-t transition-colors ${at === i ? 'bg-ink' : 'bg-muted'}`}
                style={{ height: step.visitors ? `max(2px, ${(step.visitors / busiest.visitors) * 100}%)` : 0 }}
              />
            </div>
          ))}
        </div>
        <div class="mt-1.5 flex justify-between text-[13px] text-muted">
          <span>{stepName(by, steps[0])}</span>
          <span>{stepName(by, steps[steps.length - 1])}</span>
        </div>
      </div>
      <details class="mt-3 text-[14px]">
        <summary class="w-fit cursor-pointer text-muted hover:text-ink">Show as a table</summary>
        <div class="mt-2 max-h-72 overflow-y-auto" tabIndex={0} role="group" aria-label={`Visitors by ${unit.toLowerCase()}`}>
          <table class="w-full text-left text-soft tabular-nums">
            <thead class="text-muted">
              <tr>
                <th scope="col" class="py-1.5 font-medium">{unit}</th>
                <th scope="col" class="py-1.5 text-right font-medium">Visitors</th>
                <th scope="col" class="py-1.5 pr-3 text-right font-medium">Page views</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-hair">
              {steps.toReversed().map((step) => (
                <tr key={step.start}>
                  <th scope="row" class="py-1.5 font-normal">{stepName(by, step)}</th>
                  <td class="py-1.5 text-right">{count.format(step.visitors)}</td>
                  <td class="py-1.5 pr-3 text-right">{count.format(step.pageviews)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

function Ranking(props: { title: string; none: string; rows: { key: string; name: string; visitors: number }[] }) {
  return (
    <div class="min-w-0">
      <h3 class="text-[15px] font-medium text-soft">{props.title}</h3>
      {props.rows.length ? (
        <ol class="mt-2 divide-y divide-hair">
          {props.rows.map(({ key, name, visitors }) => (
            <li key={key} class="flex items-baseline justify-between gap-4 py-2 text-[15px]">
              <span class="min-w-0 truncate text-ink" title={name}>{name}</span>
              <span class="shrink-0 text-muted tabular-nums">
                {count.format(visitors)}
                <span class="sr-only"> {visitors === 1 ? 'visitor' : 'visitors'}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p class="mt-2 text-[14px] text-muted">{props.none}</p>
      )}
    </div>
  );
}

function Counts({ visits, episodes }: { visits: Visits; episodes: EpisodeOption[] }) {
  const sum = total(visits.steps);
  const top = useMemo(() => visitedEpisodes(visits.paths, episodes).slice(0, ROWS), [visits, episodes]);
  if (!sum.pageviews) return <Note>No visits in this time yet.</Note>;
  return (
    <div class="space-y-7">
      <dl class="flex flex-wrap gap-x-12 gap-y-4">
        {([['Visitors', sum.visitors], ['Page views', sum.pageviews]] as const).map(([label, value]) => (
          <div key={label}>
            <dt class="text-[14px] text-muted">{label}</dt>
            <dd class="display text-4xl">{count.format(value)}</dd>
          </div>
        ))}
      </dl>
      {/* A new chart for each span: a bar tapped on one may not exist on the next. */}
      <Chart key={visits.steps[0].start} by={visits.by} steps={visits.steps} />
      <Ranking
        title="Top episodes"
        none={
          episodes.length
            ? 'None of your episodes’ current pages are among the most visited.'
            : 'We could not read your feed’s episodes just now. Reload in a minute.'
        }
        rows={top.map(({ episode, visitors }) => ({ key: episode.id, name: episodeName(episode), visitors }))}
      />
      <div class="grid gap-7 sm:grid-cols-2">
        <Ranking
          title="Where they came from"
          none="Nothing yet."
          rows={visits.referrers.map(({ name, visitors }) => ({ key: name, name: name || 'Direct or unknown', visitors }))}
        />
        <Ranking
          title="Countries"
          none="Nothing yet."
          rows={visits.countries.map(({ name, visitors }) => ({ key: name, name: countryName(name), visitors }))}
        />
      </div>
      <p class="max-w-prose text-[14px] text-muted">
        Someone who comes back another day counts again. These are visits to your site; your podcast host counts downloads.
        Updated about once an hour, in UTC.
      </p>
    </div>
  );
}

const Note = (props: { children: ComponentChildren }) => (
  <p class="max-w-prose rounded-2xl bg-panel/60 p-5 text-[15px] text-soft ring-1 ring-hair">{props.children}</p>
);

/** What has to happen before there is anything to show. */
const whyNone = (counting: boolean, published: ShowSettings | null) =>
  !published
    ? 'Counts start once your site is live.'
    : !counting
      ? 'Visitors aren’t being counted. To start, turn on Count visitors and publish.'
      : !published.analytics
        ? 'Publish to start counting.'
        : 'Counting starts the next time your site updates, such as when a new episode comes out. To start sooner, press Update from feed at the top of this page.';

export default function VisitorsSection(props: {
  showId: string;
  episodes: EpisodeOption[];
  draft: ShowSettings;
  published: ShowSettings | null;
  update: Update;
}) {
  const { showId, draft, published } = props;
  const [period, setPeriod] = useState<Period>('30d');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  // Asked for once the owner scrolls near, not on every visit to settings.
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!box.current) return;
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setNear(true);
        watch.disconnect();
      },
      { rootMargin: '400px' }
    );
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (!near || !published) return;
    let stale = false;
    setProblem(null);
    void (async () => {
      const response = await fetch(`/api/shows/${encodeURIComponent(showId)}/visits?period=${period}`, {
        signal: AbortSignal.timeout(ANSWERS_MS)
      }).catch(() => null);
      const body = response?.ok ? ((await response.json().catch(() => null)) as { visits: Visits | null } | null) : null;
      const why = body ? null : await errorOf(response?.ok ? null : response);
      if (stale) return;
      if (body) setAnswer({ period, visits: body.visits });
      setProblem(why);
    })();
    return () => {
      stale = true;
    };
  }, [near, showId, period, published, tries]);

  const loading = answer?.period !== period;
  return (
    <Section id="visitors" title="Visitors" lede="How many people visit your site, and what brings them.">
      <Toggle
        label="Count visitors"
        description="Private and cookie-free, with Vercel Web Analytics."
        checked={draft.analytics}
        onChange={(analytics) => props.update((d) => ({ ...d, analytics }))}
      />
      <div ref={box} class="space-y-7">
        {published && !(answer && !answer.visits) && (
          <div role="group" aria-label="Time shown" class="flex w-fit gap-1 rounded-full bg-panel p-1 ring-1 ring-hair">
            {PERIODS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === period}
                onClick={() => setPeriod(id)}
                class="rounded-full px-3 py-1 text-[14px] text-muted transition hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink"
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {!published ? (
          <Note>{whyNone(draft.analytics, published)}</Note>
        ) : problem ? (
          <div role="alert" class="space-y-3">
            <p class="text-[15px] text-iris">{problem}</p>
            <button type="button" class={quietButton} onClick={() => setTries((n) => n + 1)}>
              Try again
            </button>
          </div>
        ) : !answer ? (
          <p role="status" class="flex min-h-40 items-center gap-2 text-[15px] text-muted">
            <Spinner /> Getting your counts…
          </p>
        ) : answer.visits ? (
          <div aria-busy={loading} class={`transition-opacity ${loading ? 'opacity-50' : ''}`}>
            <Counts visits={answer.visits} episodes={props.episodes} />
          </div>
        ) : (
          <Note>{whyNone(draft.analytics, published)}</Note>
        )}
      </div>
    </Section>
  );
}
