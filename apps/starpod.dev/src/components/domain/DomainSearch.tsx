/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';

import { ApiError, dollars, type DomainQuote, type DomainsApi } from './api';

/** Wraps before the ending, never inside it, so `.fm` stays readable on a phone. */
function Name({ name }: { name: string }) {
  const dot = name.indexOf('.');
  return (
    <>
      <span class="break-all">{name.slice(0, dot)}</span>
      <wbr />
      <span class="whitespace-nowrap">{name.slice(dot)}</span>
    </>
  );
}

export type Choice = Extract<DomainQuote, { available: true }>;

/** Live prices as the customer types, starting with the show's own name. */
export default function DomainSearch({
  api,
  slug,
  onChoose
}: {
  api: DomainsApi;
  slug: string;
  onChoose: (choice: Choice) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<DomainQuote[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(
      async () => {
        try {
          const { results } = await api.search(query, controller.signal);
          setResults(results);
          setProblem(null);
        } catch (error) {
          if (controller.signal.aborted) return;
          setProblem(
            error instanceof ApiError
              ? error.message
              : 'Search is not answering. Try again.'
          );
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      },
      query ? 350 : 0
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const available = results?.filter((r) => r.available).length ?? 0;

  return (
    <div class="space-y-4">
      <div class="space-y-2">
        <label for="domain-search" class="text-muted block text-[15px]">
          Search for a name
        </label>
        <div class="relative">
          <svg
            viewBox="0 0 20 20"
            class="stroke-faint pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 fill-none stroke-2"
            aria-hidden="true"
          >
            <circle cx="9" cy="9" r="6" />
            <path d="m13.5 13.5 4 4" stroke-linecap="round" />
          </svg>
          <input
            id="domain-search"
            type="search"
            autoComplete="off"
            autoCapitalize="none"
            spellcheck={false}
            placeholder={slug}
            value={query}
            onInput={(event) => setQuery(event.currentTarget.value)}
            aria-controls="domain-results"
            class="bg-night text-ink ring-hair-strong placeholder:text-faint focus:ring-aqua w-full rounded-xl py-3 pr-4 pl-11 font-mono ring-1 transition outline-none focus:ring-2"
          />
        </div>
      </div>

      <p class="sr-only" aria-live="polite">
        {loading
          ? 'Searching…'
          : results
            ? `${available} of ${results.length} names available`
            : ''}
      </p>
      {problem && (
        <p role="alert" class="text-iris text-[15px]">
          {problem}
        </p>
      )}

      <ul
        id="domain-results"
        class={`divide-hair ring-hair divide-y overflow-hidden rounded-xl ring-1 transition-opacity ${loading && results ? 'opacity-60' : ''}`}
        aria-busy={loading}
      >
        {!results &&
          [0, 1, 2, 3].map((i) => (
            <li
              key={i}
              class="flex h-[62px] items-center px-4"
              aria-hidden="true"
            >
              <span class="bg-raised h-3 w-40 rounded-full motion-safe:animate-pulse" />
            </li>
          ))}
        {results?.map((result) =>
          result.available ? (
            <li
              key={result.name}
              class="flex items-center justify-between gap-3 px-4 py-3"
            >
              <div class="min-w-0">
                <p class="text-ink font-mono text-[15px] sm:text-base">
                  <Name name={result.name} />
                </p>
                <p class="text-muted text-[13px]">
                  <span class="text-soft">{dollars(result.price)}</span> a year
                  {result.renewalPrice !== result.price &&
                    `, then ${dollars(result.renewalPrice)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onChoose(result)}
                aria-label={`Choose ${result.name} for ${dollars(result.price)} a year`}
                class="text-soft ring-hair-strong hover:text-ink hover:ring-aqua shrink-0 rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1 transition"
              >
                Choose
              </button>
            </li>
          ) : (
            <li
              key={result.name}
              class="flex items-center justify-between gap-3 px-4 py-3 opacity-45"
            >
              <p class="text-muted decoration-faint font-mono text-[15px] line-through sm:text-base">
                <Name name={result.name} />
              </p>
              <span class="text-faint shrink-0 text-[13px]">
                Taken<span class="sr-only">, not available</span>
              </span>
            </li>
          )
        )}
        {results?.length === 0 && (
          <li class="text-muted px-4 py-3 text-[15px]">
            Type a name to see what is free.
          </li>
        )}
      </ul>
    </div>
  );
}
