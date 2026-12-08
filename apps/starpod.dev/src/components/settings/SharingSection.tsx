// How the site looks when a link to it is shared, and whether search
// engines and analytics see it.
import type { ShowSettings } from '../../server/model';
import type { Update } from './ShowSection';
import { Section, Toggle } from './ui';

type Card = { title: string; description: string; artwork: string | undefined; host: string };

function Artwork(props: { artwork: string | undefined; title: string; class: string }) {
  return props.artwork ? (
    <img src={props.artwork} alt="" class={`${props.class} object-cover`} />
  ) : (
    <div class={`${props.class} grid place-items-center bg-raised font-display text-4xl text-muted`}>{props.title.slice(0, 1)}</div>
  );
}

/** Bluesky's link card: the image across the top, then title, description, domain. */
function BlueskyCard(card: Card) {
  return (
    <figure class="space-y-2">
      <figcaption class="text-[13px] text-muted">Bluesky</figcaption>
      <div class="overflow-hidden rounded-xl bg-[oklch(20%_0.02_255)] ring-1 ring-[oklch(32%_0.03_255)]">
        <Artwork artwork={card.artwork} title={card.title} class="aspect-[1.91/1] w-full" />
        <div class="space-y-1 border-t border-[oklch(32%_0.03_255)] p-3">
          <p class="line-clamp-2 text-[15px] leading-snug font-semibold text-[oklch(96%_0.005_255)]">{card.title}</p>
          <p class="line-clamp-2 text-[13px] leading-snug text-[oklch(78%_0.02_255)]">{card.description}</p>
          <p class="flex items-center gap-1 border-t border-[oklch(32%_0.03_255)] pt-2 text-[12px] text-[oklch(70%_0.02_255)]">
            <svg viewBox="0 0 16 16" class="size-3" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <circle cx="8" cy="8" r="6" />
              <path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" />
            </svg>
            {card.host}
          </p>
        </div>
      </div>
    </figure>
  );
}

/** iMessage's rich link: the image, then a grey strip with title and domain. */
function MessagesCard(card: Card) {
  return (
    <figure class="space-y-2">
      <figcaption class="text-[13px] text-muted">Messages</figcaption>
      <div class="ml-auto max-w-64 overflow-hidden rounded-[18px] bg-[oklch(30%_0.005_260)]">
        <Artwork artwork={card.artwork} title={card.title} class="aspect-square w-full" />
        <div class="px-3 py-2">
          <p class="line-clamp-2 text-[13px] leading-tight font-semibold text-[oklch(97%_0_0)]">{card.title}</p>
          <p class="text-[12px] text-[oklch(72%_0.005_260)]">{card.host}</p>
        </div>
      </div>
    </figure>
  );
}

export default function SharingSection(props: {
  draft: ShowSettings;
  title: string;
  artwork: string | undefined;
  siteUrl: string;
  update: Update;
}) {
  const { draft, update } = props;
  const card: Card = {
    title: props.title,
    description: draft.description,
    artwork: props.artwork,
    host: props.siteUrl.replace(/^https?:\/\//, '')
  };
  return (
    <Section
      id="sharing"
      title="Search & sharing"
      lede="When someone shares your site, this is the card that unfolds. It uses your show’s name, artwork and description."
    >
      <div class="grid gap-6 rounded-2xl bg-panel/60 p-5 ring-1 ring-hair sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] sm:items-end">
        <BlueskyCard {...card} />
        <MessagesCard {...card} />
      </div>
      <Toggle
        label="Show up in search engines"
        description="Lets Google and others list your site. Turn off while you’re getting it ready."
        checked={draft.indexable}
        onChange={(indexable) => update((d) => ({ ...d, indexable }))}
      />
      <Toggle
        label="Count visitors"
        description="Private, cookie-free page view counts from Vercel Web Analytics."
        checked={draft.analytics}
        onChange={(analytics) => update((d) => ({ ...d, analytics }))}
      />
    </Section>
  );
}
