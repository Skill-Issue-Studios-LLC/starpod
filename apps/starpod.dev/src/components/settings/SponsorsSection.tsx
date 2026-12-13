// Every sponsor, each a link to its own page.
import { personId, type Sponsor } from '../../server/cast';
import { AddByName } from './PeopleSection';
import { Avatar } from './Photo';
import type { Update } from './ShowSection';
import { Section } from './ui';

export default function SponsorsSection(props: {
  base: string;
  sponsors: Sponsor[];
  episodes: ReadonlySet<string>;
  update: Update;
  open: (path: string) => void;
}) {
  return (
    <Section id="sponsors" title="Sponsors" lede="Who presents your episodes. Each episode shows its sponsors, linked.">
      {props.sponsors.length > 0 && (
        <ul class="divide-y divide-hair rounded-2xl bg-panel/60 ring-1 ring-hair">
          {props.sponsors.map((sponsor) => {
            const count = sponsor.episodes.filter((id) => props.episodes.has(id)).length;
            return (
              <li key={sponsor.id}>
                <a
                  href={`${props.base}/sponsors/${sponsor.id}`}
                  onClick={(event) => {
                    event.preventDefault();
                    props.open(`sponsors/${sponsor.id}`);
                  }}
                  class="group flex items-center gap-3 px-4 py-3"
                >
                  <Avatar src={sponsor.logo} name={sponsor.name} />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-[15px] font-medium text-ink group-hover:text-aqua">
                      {sponsor.name || 'Unnamed'}
                    </span>
                    <span class="block truncate text-[14px] text-muted">
                      {count ? `Presents ${count} episode${count === 1 ? '' : 's'}` : 'Not on an episode yet'}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
      <AddByName
        label="Add a sponsor"
        onAdd={(name) => {
          const id = personId(name, new Set(props.sponsors.map((s) => s.id)));
          props.update((d) => ({ ...d, sponsors: [...d.sponsors, { id, name, url: '', logo: null, episodes: [] }] }));
          props.open(`sponsors/${id}`);
        }}
      />
    </Section>
  );
}
