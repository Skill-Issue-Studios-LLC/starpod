// The settings page: one draft, edited in sections, saved as you go, shown
// beside the real site, and shipped from one bar.
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { SITE_URL_EVENT } from '../domain/api';
import { changes } from '../../lib/changes';
import { collectable } from '../../lib/collections';
import { draftProblems } from '../../lib/fields';
import { nextLookMs } from '../../lib/payment-looks';
import { mail } from '../../lib/product';
import type { Deployment, Plan, ShowCollection, ShowSettings } from '../../server/model';
import { SAVE_FAILURES, useAutosave, type SaveFailure, type SaveState as Save } from './autosave';
import { sameSettings } from '../../lib/same-settings';
import { takeCheckoutIntent, useBuilds } from './builds';
import CollectionPage from './CollectionPage';
import CollectionsSection from './CollectionsSection';
import ContactSection, { type Contact } from './ContactSection';
import DeleteSection from './DeleteSection';
import ListenSection from './ListenSection';
import LookSection from './LookSection';
import NavigationSection from './NavigationSection';
import type { EpisodeOption } from './episodes';
import PeopleSection from './PeopleSection';
import PersonPage from './PersonPage';
import PlanSection from './PlanSection';
import Preview from './Preview';
import PublishBar from './PublishBar';
import SharingSection from './SharingSection';
import ShowSection from './ShowSection';
import SponsorPage from './SponsorPage';
import SponsorsSection from './SponsorsSection';
import { CheckIcon, quietButton, Section, Spinner } from './ui';

export type SettingsProps = {
  show: { id: string; ownerId: string; slug: string; title: string; artwork?: string };
  draft: ShowSettings;
  published: ShowSettings | null;
  /** The settings the feed suggests, for "from your feed" and reset. */
  fromFeed: ShowSettings;
  canGoLive: boolean;
  plan: Plan['state'];
  /** Starting Standard starts its free trial. */
  getsFreeTrial: boolean;
  /** When the free trial under way ends, in ms. */
  freeUntil: number | null;
  siteUrl: string;
  /** The newest build that finished, for the preview. */
  preview: { url: string } | null;
  /**
   * The newest build, if it is still running (e.g. the first preview from
   * onboarding) or failed, so a reload keeps its message and retry.
   */
  building: Deployment | null;
  /** `building` is of the published settings, not of a draft. */
  updating: boolean;
  /** Back from Standard's checkout. */
  subscribed: 'paid' | 'pending' | null;
  /** Which look for a pending payment this page is, from 1. */
  look: number;
  /** The feed's episodes, oldest first, for the people and sponsor pages. */
  episodes: EpisodeOption[];
  /** The page within settings: `people/<id>`, `sponsors/<id>`, `collections/<slug>`, or '' for all of them. */
  view: string;
  /** The show's claim link, while one is out. */
  claimUrl: string | null;
  contact: Contact;
  /** The Domain section, its own island. */
  children?: ComponentChildren;
};

/** One array for every render, so what is worked out from it is kept. */
const NO_COLLECTIONS: ShowCollection[] = [];

const SECTIONS = [
  ['show', 'Show'],
  ['look', 'Look'],
  ['listen', 'Listen'],
  ['people', 'People'],
  ['sponsors', 'Sponsors'],
  ['collections', 'Collections'],
  ['navigation', 'Navigation'],
  ['sharing', 'Search & sharing'],
  ['contact', 'Contact form'],
  ['domain', 'Domain'],
  ['plan', 'Plan']
] as const;

function SaveState({ state }: Pick<Save, 'state'>) {
  return (
    // Only where a save lands is announced. "Saving…" is left out of the
    // live region: every pause in typing starts one, and a screen reader
    // would read each one out.
    <p class="flex shrink-0 items-center gap-1.5 text-[14px] text-muted" role="status" aria-live="polite">
      {state === 'saving' && <span aria-hidden="true">Saving…</span>}
      {state === 'saved' && (
        <>
          <CheckIcon /> Saved
        </>
      )}
      {state === 'failed' && <span class="text-iris">Not saved</span>}
    </p>
  );
}

/** Why the draft isn't saved, on a line of its own under the bar. */
function SaveProblem({ why }: { why: SaveFailure }) {
  return (
    <p id="save-problem" class="basis-full scroll-mt-4 text-[14px] text-iris" role="alert">
      {SAVE_FAILURES[why]}
      {why === 'signed-out' && (
        <>
          {' '}
          <a href="/sign-in" target="_blank" class="text-aqua underline underline-offset-4 hover:text-ink">
            Sign in<span class="sr-only"> (opens in a new tab)</span> ↗
          </a>
        </>
      )}
      {why === 'gone' && (
        <>
          {' '}
          <a href="/app" class="text-aqua underline underline-offset-4 hover:text-ink">
            Go to your shows
          </a>
        </>
      )}
    </p>
  );
}

export default function Settings(props: SettingsProps) {
  const [draft, setDraft] = useState(props.draft);
  // What the page reads from the feed, all of which another address changes.
  const [feed, setFeed] = useState({
    title: props.show.title,
    artwork: props.show.artwork,
    fromFeed: props.fromFeed,
    episodes: props.episodes
  });
  const { fromFeed, episodes } = feed;
  const show = { ...props.show, title: feed.title, artwork: feed.artwork };
  const [published, setPublished] = useState(props.published);
  const [preview, setPreview] = useState({ url: props.preview?.url ?? null, version: 0 });
  const [builtTheme, setBuiltTheme] = useState(props.draft.theme);
  const [previewOpen, setPreviewOpen] = useState(false);
  // The preview sits beside the settings on a wide screen and opens over them on a narrow one,
  // where its frame loads only once opened.
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const query = matchMedia('(min-width: 1024px)');
    const change = () => setWide(query.matches);
    change();
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  const save = useAutosave(show.id, draft);

  // Open over the settings, the preview is a modal: the rest of the page is
  // out of reach, focus starts on Close, Escape closes, and focus returns to
  // the Preview button.
  const overlaid = previewOpen && wide === false;
  const overlay = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = overlay.current;
    if (!overlaid || !dialog) return;
    const undo = inertAround(dialog);
    dialog.querySelector<HTMLElement>('[data-preview-close]')?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setPreviewOpen(false);
    document.addEventListener('keydown', onKey);
    const back = opener.current;
    return () => {
      undo();
      document.removeEventListener('keydown', onKey);
      back?.focus();
    };
  }, [overlaid]);

  // People and sponsors have pages of their own, at their own addresses.
  const base = `/app/${show.slug}`;
  const [view, setView] = useState(props.view);
  // The sections are hidden while a page is open, so whatever was pressed to
  // get here is gone: focus has to be put somewhere. The heading of the page
  // opened, or of the section come back to.
  const heading = useRef<HTMLHeadingElement>(null);
  const land = useRef<string | null>(null);
  const open = (path: string, hash = '') => {
    history.pushState(null, '', `${base}${path && `/${path}`}${hash}`);
    land.current = hash && `${hash}-title`;
    setView(path);
    if (hash) requestAnimationFrame(() => document.querySelector(hash)?.scrollIntoView());
    else scrollTo({ top: 0 });
  };
  const opened = useRef(false);
  useEffect(() => {
    // Not on arrival: the page is where the owner already is.
    if (!opened.current) {
      opened.current = true;
      return;
    }
    const target = land.current ? document.querySelector<HTMLElement>(land.current) : heading.current;
    land.current = null;
    target?.focus();
  }, [view]);
  useEffect(() => {
    const back = () => setView(location.pathname.slice(base.length + 1));
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, [base]);
  const [kind, id] = view.split('/');
  const person = kind === 'people' ? draft.people.find((p) => p.id === id) : undefined;
  const sponsor = kind === 'sponsors' ? draft.sponsors.find((s) => s.id === id) : undefined;
  const collection = kind === 'collections' ? draft.collections?.find((c) => c.slug === id) : undefined;
  // One title a view, so the window and the history say where you are.
  const page = person?.name || sponsor?.name || collection?.title;
  useEffect(() => {
    document.title = `${page ? `${page} · ` : ''}${show.title} · Starpod`;
  }, [page, show.title]);
  const collectableEpisodes = useMemo(() => collectable(episodes), [episodes]);
  const episodeIds = useMemo(() => new Set(episodes.map((e) => e.id)), [episodes]);

  // A production build's settings are published once it is ready, so a
  // failed build leaves its changes pending. The server says what is
  // published when it is, so a build resumed after a reload updates it too.
  const onScreen = useRef(draft);
  onScreen.current = draft;
  const builds = useBuilds(show.id, show.ownerId, props.building, props.updating, {
    beforeStart: save.flush,
    current: () => onScreen.current,
    started: (_deployment, saved) => setBuiltTheme(saved.theme),
    ready: (deployment, nowPublished) => {
      // A site updated from its feed is no preview of a draft that differs.
      const built = deployment.publishes?.settings;
      if (!builds.updating || !built || sameSettings(built, onScreen.current)) {
        setPreview((p) => ({ ...p, url: deployment.url, version: p.version + 1 }));
      }
      // What the server published, which is this build's settings unless a
      // newer publish overtook it.
      if (nowPublished !== undefined) setPublished(nowPublished);
    }
  });

  // Back from checkout, paid: publish what Publish was pressed on, if that
  // is still the draft; edited meanwhile (another tab), leave it to the
  // owner. Still confirming: look again shortly, for a while.
  const [returnPublish, setReturnPublish] = useState<'started' | 'left' | null>(null);
  const wait = props.subscribed === 'pending' ? nextLookMs(props.look) : null;
  const [checking, setChecking] = useState(false);
  // Reloads to look again, but only once every edit is saved: a reload
  // would drop one still on its way, and the page that would retry it.
  const lookAgain = async (look: number) => {
    const saved = await save.flush();
    if (saved.ok && sameSettings(saved.draft, onScreen.current)) {
      location.replace(`${location.pathname}?subscribed=${look}`);
      return true;
    }
    return false;
  };
  useEffect(() => {
    if (!props.subscribed) return;
    history.replaceState(null, '', location.pathname);
    if (props.subscribed === 'paid') {
      // Published only if what is saved when the build starts is exactly
      // the draft Publish was pressed on, every field of it.
      const intended = takeCheckoutIntent(show.id, show.ownerId);
      if (intended) {
        setReturnPublish('started');
        void builds.start('production', intended).then((started) => {
          if (!started) setReturnPublish('left');
        });
      } else {
        setReturnPublish('left');
      }
      return;
    }
    if (wait === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      if (!(await lookAgain(props.look + 1))) timer = setTimeout(look, wait);
    };
    timer = setTimeout(look, wait);
    return () => clearTimeout(timer);
  }, []);

  const [siteUrl, setSiteUrl] = useState(props.siteUrl);
  useEffect(() => {
    const follow = (event: Event) => setSiteUrl((event as CustomEvent<string>).detail);
    addEventListener(SITE_URL_EVENT, follow);
    return () => removeEventListener(SITE_URL_EVENT, follow);
  }, []);

  const changed = useMemo(() => (published ? changes(published, draft) : []), [published, draft]);
  // Every field, labeled or not (such as the Apple ID behind the site's app banner).
  const unpublished = published ? !sameSettings(published, draft) : false;
  const problems = useMemo(() => draftProblems(draft, episodes), [draft, episodes]);
  const building = builds.build.state === 'building' || builds.build.state === 'starting';
  const address = siteUrl.replace(/^https?:\/\//, '');

  return (
    <div class="mx-auto grid w-full max-w-[1600px] gap-10 lg:grid-cols-2">
      <div class="min-w-0" data-settings>
        <div class="pt-4">
          <h1 class="display text-3xl break-words md:text-4xl">{show.title}</h1>
          <a
            href={siteUrl}
            target="_blank"
            rel="noopener"
            class="mt-1 inline-block font-mono text-[13px] break-all text-muted hover:text-aqua"
          >
            {address}
          </a>
          {published && props.canGoLive && (
            <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
              <button
                type="button"
                class={quietButton}
                aria-describedby="update-hint"
                disabled={building || builds.build.state === 'checkout'}
                onClick={() => void builds.update()}
              >
                Update from feed
              </button>
              <p id="update-hint" class="max-w-prose min-w-0 flex-1 basis-64 text-[14px] text-muted">
                New episodes appear on their own within about an hour. Press this after you edit an episode, or your show’s
                name or artwork, at your podcast host.
              </p>
            </div>
          )}
        </div>
        <div data-bar class="tall:sticky top-0 z-20 -mx-6 mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-hair bg-deep/85 px-6 py-2.5 backdrop-blur-xl">
          {view ? (
            <a
              href={`${base}#${kind}`}
              onClick={(event) => {
                event.preventDefault();
                open('', `#${kind}`);
              }}
              class="min-w-0 flex-1 truncate text-[14px] text-muted hover:text-ink"
            >
              <span aria-hidden="true">‹ </span>All {kind === 'sponsors' || kind === 'collections' ? kind : 'people'}
            </a>
          ) : (
          // Fades at the edge, so a section cut off there shows there is more; the padding lets the last one clear it.
          <nav aria-label="Settings sections" class="-mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto mask-r-from-[calc(100%-2.5rem)] pr-10 [scrollbar-width:none] lg:gap-0">
            {SECTIONS.map(([id, label]) => (
              <a
                key={id}
                href={`#${id}`}
                class="shrink-0 rounded-full px-3 py-1 text-[14px] whitespace-nowrap text-muted transition hover:bg-raised hover:text-ink lg:px-2"
              >
                {label}
              </a>
            ))}
          </nav>
          )}
          <SaveState state={save.state.state} />
          <button
            type="button"
            class="shrink-0 rounded-full px-3.5 py-1.5 text-[14px] font-semibold text-soft ring-1 ring-hair-strong hover:text-ink lg:hidden"
            ref={opener}
            onClick={() => setPreviewOpen(true)}
          >
            Preview
          </button>
          {save.state.state === 'failed' && <SaveProblem why={save.state.why} />}
        </div>
        {save.state.state === 'failed' && (
          // The bar scrolls away on a short page, and whoever types on there has to know.
          <a
            data-bar
            href="#save-problem"
            class="sticky top-0 z-20 -mx-6 block border-b border-hair bg-deep/85 px-6 py-1.5 text-[14px] text-iris backdrop-blur-xl tall:hidden"
          >
            Not saved. <span class="underline underline-offset-4">See why</span>
          </a>
        )}

        {props.subscribed === 'pending' && wait === null ? (
          <div class="mt-6 space-y-3 rounded-2xl bg-panel p-5 ring-1 ring-hair-strong" role="status">
            <p class="display text-xl text-ink">We haven’t heard about your payment yet</p>
            <p class="max-w-prose text-[15px] text-soft">
              If you paid, you don’t need to pay again. Polar can take up to half an hour to tell us. Your plan starts by
              itself when it does, and then you can press Publish. If it hasn’t started by then, press Start Standard: we ask
              Polar about your payment and don’t charge you twice. If that doesn’t help,{' '}
              <a class="text-aqua underline underline-offset-4 hover:text-ink" href={mail(`My payment for ${show.slug} is not confirmed`)}>
                email us
              </a>
              .
            </p>
            <button
              type="button"
              class={quietButton}
              disabled={checking}
              onClick={async () => {
                setChecking(true);
                if (!(await lookAgain(1))) setChecking(false);
              }}
            >
              {checking ? 'Checking…' : 'Check again'}
            </button>
          </div>
        ) : props.subscribed && (
          <div class="subscribed mt-6 rounded-2xl bg-aqua/10 p-5 ring-1 ring-aqua/40" role="status">
            <p class="display text-xl text-ink">You’re on Standard. Thank you.</p>
            <p class="mt-1 flex items-center gap-2 text-[15px] text-soft">
              {builds.build.state === 'ready' && builds.build.target === 'production' ? (
                'Your site is live. Share it with your listeners.'
              ) : props.subscribed === 'paid' &&
                returnPublish === 'started' &&
                (builds.build.state === 'starting' || builds.build.state === 'building') &&
                builds.build.target === 'production' ? (
                'Your site goes live as soon as this build finishes.'
              ) : props.subscribed === 'paid' ? (
                'Press Publish when you’re ready to go live.'
              ) : (
                <>
                  <Spinner /> Confirming your payment…
                </>
              )}
            </p>
          </div>
        )}

        {view ? (
          person ? (
            <>
              <h2 ref={heading} tabIndex={-1} class="display mt-8 text-2xl outline-none">
                {person.name || 'Unnamed'}
              </h2>
              <PersonPage
                key={person.id}
                showId={show.id}
                person={person}
                people={draft.people}
                episodes={episodes}
                update={setDraft}
                onRemoved={() => open('', '#people')}
              />
            </>
          ) : sponsor ? (
            <>
              <h2 ref={heading} tabIndex={-1} class="display mt-8 text-2xl outline-none">
                {sponsor.name || 'Unnamed'}
              </h2>
              <SponsorPage
                key={sponsor.id}
                showId={show.id}
                sponsor={sponsor}
                episodes={episodes}
                update={setDraft}
                onRemoved={() => open('', '#sponsors')}
              />
            </>
          ) : collection ? (
            <>
              <h2 ref={heading} tabIndex={-1} class="display mt-8 text-2xl outline-none">
                {collection.title || 'Unnamed'}
              </h2>
              <CollectionPage
                key={collection.slug}
                collection={collection}
                episodes={collectableEpisodes}
                siteUrl={siteUrl}
                update={setDraft}
                onRemoved={() => open('', '#collections')}
              />
            </>
          ) : (
            <p class="py-10 text-[15px] text-muted">
              Nothing is here. It may have been removed.{' '}
              <a href={base} onClick={(event) => (event.preventDefault(), open(''))} class="text-aqua underline underline-offset-4 hover:text-ink">
                Back to settings
              </a>
            </p>
          )
        ) : null}
        <div hidden={Boolean(view)}>
        <ShowSection
          showId={show.id}
          title={show.title}
          draft={draft}
          episodes={episodes}
          fromFeed={fromFeed}
          update={setDraft}
          onFeed={({ url, title, artwork, fromFeed, episodes }) => {
            setFeed({ title, artwork, fromFeed, episodes });
            setDraft((d) => ({ ...d, rssFeed: url }));
          }}
        />
        <LookSection showId={show.id} artwork={show.artwork} draft={draft} update={setDraft} />
        <ListenSection draft={draft} fromFeed={fromFeed} update={setDraft} />
        <PeopleSection base={base} people={draft.people} episodes={episodes} update={setDraft} open={open} />
        <SponsorsSection base={base} sponsors={draft.sponsors} episodes={episodeIds} update={setDraft} open={open} />
        <CollectionsSection
          base={base}
          showTitle={show.title}
          collections={draft.collections ?? NO_COLLECTIONS}
          episodes={collectableEpisodes}
          update={setDraft}
          open={open}
        />
        <NavigationSection draft={draft} update={setDraft} />
        <SharingSection draft={draft} title={show.title} artwork={show.artwork} siteUrl={siteUrl} update={setDraft} />
        <ContactSection showId={show.id} contact={props.contact} />
        <Section id="domain" title="Domain" lede="Where listeners find your site.">
          {props.children}
        </Section>
        <PlanSection
          showId={show.id}
          plan={props.plan}
          getsFreeTrial={props.getsFreeTrial}
          freeUntil={props.freeUntil}
          busy={building || builds.build.state === 'checkout'}
          onSubscribe={() => builds.start('production')}
          claimUrl={props.claimUrl}
        />
        <DeleteSection showId={show.id} slug={show.slug} plan={props.plan} />
        </div>

        <div data-bar class="tall:sticky bottom-0 z-20 -mx-6 mt-6 sm:bottom-4 sm:mx-0 sm:mb-4">
          <PublishBar
            build={builds.build}
            updating={builds.updating}
            changes={changed}
            unpublished={unpublished}
            neverPublished={!published}
            problems={problems}
            canGoLive={props.canGoLive || props.plan === 'paused'}
            getsFreeTrial={props.getsFreeTrial}
            siteUrl={siteUrl}
            onPreview={() => builds.start('preview')}
            onPublish={() => builds.start('production')}
            onUpdate={() => void builds.update()}
            onDismiss={builds.dismiss}
            onShowSection={(section) => open('', `#${section}`)}
          />
        </div>
      </div>

      <aside
        ref={overlay}
        role={overlaid ? 'dialog' : undefined}
        aria-modal={overlaid ? 'true' : undefined}
        aria-label="Preview of your site"
        class={`${previewOpen ? 'fixed inset-0 z-40 flex bg-deep p-4' : 'hidden'} lg:sticky lg:top-4 lg:z-auto lg:flex lg:h-[calc(100dvh-2rem)] lg:bg-transparent lg:p-0`}
      >
        <div class="flex min-h-0 w-full flex-col">
          {(wide || previewOpen) && (
          <Preview
            device={wide ? 'desktop' : 'phone'}
            url={preview.url}
            version={preview.version}
            theme={draft.theme}
            builtTheme={builtTheme}
            building={building && !builds.updating}
            failed={builds.build.state === 'error' && builds.build.target === 'preview' ? builds.build.message : null}
            onRetry={() => builds.start('preview')}
            address={address}
            onClose={previewOpen ? () => setPreviewOpen(false) : undefined}
          />
          )}
        </div>
      </aside>
    </div>
  );
}

/** Makes everything but `el` and its ancestors inert, as a modal dialog does. Returns the undo. */
function inertAround(el: HTMLElement): () => void {
  const made: Element[] = [];
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    for (const sibling of Array.from(node.parentElement?.children ?? [])) {
      if (sibling === node || sibling.hasAttribute('inert')) continue;
      sibling.setAttribute('inert', '');
      made.push(sibling);
    }
  }
  return () => made.forEach((sibling) => sibling.removeAttribute('inert'));
}
