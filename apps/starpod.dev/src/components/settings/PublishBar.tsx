// The one bar that says what changed and ships it. It shows while the
// draft differs from what is live, while a build runs, and once it lands.
import { useEffect, useRef, useState } from 'preact/hooks';

import type { Problem } from '../../lib/fields';
import { FREE_DAYS, PRICE } from '../../lib/product';
import type { Build } from './builds';
import { CheckIcon, primaryButton, quietButton, Spinner } from './ui';

type Props = {
  build: Build;
  /** The build is for the feed's changes, not the draft's. */
  updating: boolean;
  changes: string[];
  /** The draft differs from what is published, in a field `changes` names or not. */
  unpublished: boolean;
  neverPublished: boolean;
  problems: Problem[];
  canGoLive: boolean;
  /** Starting Standard starts its free trial. */
  getsFreeTrial: boolean;
  siteUrl: string;
  onPreview: () => void;
  onPublish: () => void;
  onUpdate: () => void;
  onDismiss: () => void;
  /** Dismissed with nothing else to show, so the bar is gone and focus needs a place to go. */
  onEmpty: () => void;
  /** Shows a settings section, from a person's or sponsor's page too. */
  onShowSection: (section: string) => void;
};

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // Hidden from the live region around it: a second-by-second count would be
  // read out a second at a time.
  return (
    <span class="font-mono text-[13px] text-muted tabular-nums" aria-hidden="true">
      {Math.max(0, Math.round((now - Date.parse(since)) / 1000))}s
    </span>
  );
}

const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

export default function PublishBar(props: Props) {
  const { build, changes, problems } = props;
  const [open, setOpen] = useState(false);
  // Its buttons give way to how the build is going, so focus moves to the bar around them.
  const bar = useRef<HTMLElement>(null);
  const from = (act: () => void) => () => {
    bar.current?.focus({ preventScroll: true });
    act();
  };
  const busy = build.state === 'starting' || build.state === 'building' || build.state === 'checkout';
  const live = build.state === 'ready' && build.target === 'production';
  const previewed = build.state === 'ready' && build.target === 'preview';

  // A finished preview says so briefly, then the bar goes back to the changes.
  useEffect(() => {
    if (!previewed) return;
    const timer = setTimeout(props.onDismiss, 4000);
    return () => clearTimeout(timer);
  }, [previewed]);

  const pending = changes.length > 0 || props.unpublished || props.neverPublished;
  const dismiss = () => {
    if (pending) return from(props.onDismiss)();
    props.onDismiss();
    props.onEmpty();
  };
  if (!pending && !busy && build.state !== 'error' && build.state !== 'conflict' && !live) return null;

  let status;
  if (build.state === 'starting' || build.state === 'building') {
    const publishing = build.target === 'production';
    status = (
      <div class="flex items-center gap-3" role="status">
        <Spinner />
        <span class="text-[15px] text-ink">
          {props.updating ? 'Updating your site from your feed…' : publishing ? 'Publishing your site…' : 'Updating your preview…'}
        </span>
        {build.state === 'building' && <Elapsed since={build.startedAt} />}
      </div>
    );
  } else if (build.state === 'checkout') {
    status = (
      <div class="flex items-center gap-3" role="status">
        <Spinner /> <span class="text-[15px]">Opening checkout…</span>
      </div>
    );
  } else if (build.state === 'conflict') {
    status = (
      <p class="text-[15px] text-iris" role="alert">
        {build.message}
      </p>
    );
  } else if (build.state === 'error') {
    status = (
      <p class="text-[15px] text-iris" role="alert">
        {props.updating ? 'The update' : build.target === 'production' ? 'Publishing' : 'The preview'} failed: {build.message}
      </p>
    );
  } else if (live && !pending) {
    status = (
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1" role="status">
        <span class="inline-flex items-center gap-1.5 rounded-full bg-aqua/15 px-2.5 py-0.5 text-[14px] font-semibold text-aqua">
          <CheckIcon /> Live
        </span>
        <a href={props.siteUrl} target="_blank" rel="noopener" class="font-mono text-[14px] text-ink underline-offset-4 hover:underline">
          {host(props.siteUrl)}
        </a>
      </div>
    );
  } else if (previewed) {
    status = (
      <p class="inline-flex items-center gap-1.5 text-[15px] text-aqua" role="status">
        <CheckIcon /> Preview updated
      </p>
    );
  } else {
    status = (
      <button
        type="button"
        class="group inline-flex items-center gap-2 rounded-md text-left text-[15px]"
        aria-expanded={open}
        aria-controls="change-list"
        onClick={() => setOpen(!open)}
      >
        <span class="size-2 rounded-full bg-iris" aria-hidden="true" />
        <span class="text-ink">
          {props.neverPublished
            ? 'Your site is not live yet'
            : changes.length === 0
              ? 'Changes not published'
              : `${changes.length} ${changes.length === 1 ? 'change' : 'changes'} not published`}
        </span>
        {changes.length > 0 && (
          <svg viewBox="0 0 12 12" class={`size-3 text-muted transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
            <path d="m2.5 7.5 3.5-3.5 3.5 3.5" />
          </svg>
        )}
      </button>
    );
  }

  const blocked = problems.length > 0;
  return (
    <section ref={bar} tabIndex={-1} aria-label="Publish" class="publish-bar outline-none rounded-t-2xl bg-raised/95 p-3 pl-5 sm:rounded-2xl shadow-[0_0_0_1px_var(--color-hair-strong),0_24px_60px_-12px_oklch(0%_0_0/0.8)] backdrop-blur-xl">
      {open && changes.length > 0 && !busy && (
        <ul id="change-list" class="mb-3 max-h-48 space-y-1 overflow-auto border-b border-hair pr-2 pb-3 text-[14px] text-soft">
          {changes.map((change) => (
            <li key={change} class="flex items-center gap-2">
              <span class="size-1 rounded-full bg-muted" aria-hidden="true" />
              {change}
            </li>
          ))}
        </ul>
      )}
      {blocked && !busy && (
        <div class="mb-3 border-b border-hair pb-3 text-[14px]">
          <p class="text-iris">Fix {problems.length === 1 ? 'this' : `these ${problems.length}`} before you publish:</p>
          <ul class="mt-1 space-y-0.5">
            {problems.map((problem) => (
              <li key={problem.field}>
                <a
                  href={`#${problem.section}`}
                  onClick={(event) => {
                    event.preventDefault();
                    props.onShowSection(problem.section);
                  }}
                  class="text-soft underline-offset-4 hover:text-ink hover:underline"
                >
                  {problem.message}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div class="min-w-0">{status}</div>
        {build.state === 'conflict' ? (
          <div class="flex gap-2">
            <button type="button" class={quietButton} onClick={dismiss}>
              Dismiss
            </button>
            <button type="button" class={primaryButton} onClick={() => location.reload()}>
              Load the saved draft
            </button>
          </div>
        ) : build.state === 'error' ? (
          <div class="flex gap-2">
            <button type="button" class={quietButton} onClick={dismiss}>
              Dismiss
            </button>
            <button
              type="button"
              class={primaryButton}
              onClick={from(props.updating ? props.onUpdate : build.target === 'production' ? props.onPublish : props.onPreview)}
            >
              Try again
            </button>
          </div>
        ) : (
          pending &&
          !busy && (
            <div class="flex w-full gap-2 sm:w-auto [&>button]:max-sm:px-3.5 [&>button]:max-sm:text-[14px]">
              <button type="button" class={quietButton} disabled={blocked} onClick={from(props.onPreview)}>
                Update preview
              </button>
              <button type="button" class={`${primaryButton} flex-1 sm:flex-none`} disabled={blocked} onClick={from(props.onPublish)}>
                {props.canGoLive ? 'Publish' : props.getsFreeTrial ? `Start ${FREE_DAYS}-day free trial` : `Start Standard — $${PRICE}/mo`}
              </button>
            </div>
          )
        )}
      </div>
    </section>
  );
}
