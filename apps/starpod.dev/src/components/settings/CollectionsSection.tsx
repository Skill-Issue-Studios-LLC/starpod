// Every collection, each a link to its own page, and the ones the feed
// suggests: a click makes one, for its owner to look over before it is published.
import { useMemo } from 'preact/hooks';

import { suggestCollections } from '../../lib/collection-suggestions';
import { countOf } from '../../lib/collections';
import { personId } from '../../server/cast';
import type { ShowCollection } from '../../server/model';
import type { EpisodeOption } from './episodes';
import { AddByName } from './PeopleSection';
import type { Update } from './ShowSection';
import { quietButton, Section } from './ui';

export default function CollectionsSection(props: {
  base: string;
  showTitle: string;
  collections: ShowCollection[];
  episodes: readonly EpisodeOption[];
  update: Update;
  open: (path: string) => void;
}) {
  const { collections, episodes } = props;
  const suggestions = useMemo(
    () => suggestCollections(props.showTitle, episodes, collections),
    [props.showTitle, episodes, collections]
  );
  const add = (made: Omit<ShowCollection, 'slug'>) => {
    const slug = personId(made.title, new Set(collections.map((c) => c.slug)), 'collection');
    props.update((d) => ({ ...d, collections: [...(d.collections ?? []), { ...made, slug }] }));
    props.open(`collections/${slug}`);
  };

  return (
    <Section
      id="collections"
      title="Collections"
      lede="Groups of episodes, such as a series or a place to start. Each gets its own page with a Play all button."
    >
      {collections.length > 0 && (
        <ul class="divide-y divide-hair rounded-2xl bg-panel/60 ring-1 ring-hair">
          {collections.map((collection) => {
            const count = countOf(collection, episodes);
            return (
              <li key={collection.slug}>
                <a
                  href={`${props.base}/collections/${collection.slug}`}
                  onClick={(event) => {
                    event.preventDefault();
                    props.open(`collections/${collection.slug}`);
                  }}
                  class="group block px-4 py-3"
                >
                  <span class="block truncate text-[15px] font-medium text-ink group-hover:text-aqua">
                    {collection.title || 'Unnamed'}
                  </span>
                  <span class="block truncate text-[14px] text-muted">
                    {count ? `${count} episode${count === 1 ? '' : 's'}` : 'No episodes yet, so it won’t be published'}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
      {suggestions.length > 0 && (
        <div role="group" aria-labelledby="suggested-collections" class="space-y-3">
          <h3 id="suggested-collections" class="text-[15px] font-medium text-soft">
            Found in your feed
          </h3>
          <ul class="divide-y divide-hair rounded-2xl ring-1 ring-hair">
            {suggestions.map(({ title, episodes: ids, match }) => (
              <li key={title} class="flex items-center gap-3 py-2.5 pr-2.5 pl-4">
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[15px] text-ink">{title}</span>
                  <span class="block text-[14px] text-muted">
                    {ids.length} episodes {match ? 'share this in their titles' : 'have this keyword'}
                  </span>
                </span>
                <button
                  type="button"
                  class={quietButton}
                  aria-label={`Make a collection of ${title}`}
                  onClick={() => add({ title, episodes: ids, ...(match && { match: [match] }) })}
                >
                  Make a collection
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <AddByName label="Add a collection" onAdd={(title) => add({ title, episodes: [] })} />
    </Section>
  );
}
