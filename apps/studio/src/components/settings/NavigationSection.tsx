// Extra links in the site's navigation. The icon follows the address
// until you pick one yourself.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { NavLink } from 'starpod/config';

import { iconFor, urlProblem, type NavLinkIcon } from '../../lib/fields';
import type { ShowSettings } from '../../server/model';
import type { Update } from './ShowSection';
import { inputClass, quietButton, Section } from './ui';

const ICONS: Record<NavLinkIcon, { label: string; path: string }> = {
  external: { label: 'Arrow', path: 'M6 4h6v6M12 4 4.5 11.5' },
  link: { label: 'Link', path: 'M7 9a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.6.6M9 7a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l.6-.6' },
  heart: { label: 'Heart', path: 'M8 13.5S2.5 10 2.5 6.2A2.7 2.7 0 0 1 8 5a2.7 2.7 0 0 1 5.5 1.2C13.5 10 8 13.5 8 13.5Z' },
  sponsor: { label: 'Star', path: 'm8 2.5 1.7 3.5 3.8.5-2.8 2.7.7 3.8L8 11.2 4.6 13l.7-3.8L2.5 6.5l3.8-.5L8 2.5Z' },
  store: { label: 'Bag', path: 'M3.5 5.5h9l-.8 8h-7.4l-.8-8ZM6 5.5V4.5a2 2 0 0 1 4 0v1' }
};

export const LinkIcon = ({ icon }: { icon: NavLinkIcon }) => (
  <svg viewBox="0 0 16 16" class="size-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d={ICONS[icon].path} />
  </svg>
);

export default function NavigationSection(props: { draft: ShowSettings; update: Update }) {
  const links = props.draft.links ?? [];
  const [touched, setTouched] = useState<Set<number>>(new Set());
  const setLinks = (change: (links: NavLink[]) => NavLink[]) =>
    props.update((d) => ({ ...d, links: change(d.links ?? []) }));
  const setLink = (index: number, change: (link: NavLink) => NavLink) =>
    setLinks((all) => all.map((link, i) => (i === index ? change(link) : link)));

  // Adding a row puts focus in it, and removing one puts focus back on Add:
  // either way what was pressed is gone from the page.
  const [landOn, setLandOn] = useState<number | null>(null);
  const labels = useRef(new Map<number, HTMLInputElement | null>());
  const add = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (landOn === null) return;
    (landOn === -1 ? add.current : labels.current.get(landOn))?.focus();
    setLandOn(null);
  }, [landOn]);

  return (
    <Section id="navigation" title="Navigation" lede="Links beside About and Contact in your site’s menu: a store, a Patreon, a newsletter.">
      {links.length > 0 && (
        <ul class="space-y-3">
          {links.map((link, index) => {
            const icon = link.icon ?? iconFor(link.href);
            const problem = touched.has(index) ? urlProblem(link.href) : null;
            return (
              <li key={index} class="rounded-2xl bg-panel/60 p-4 ring-1 ring-hair">
                <div class="grid gap-3 sm:grid-cols-[auto_minmax(0,0.8fr)_minmax(0,1.2fr)_auto] sm:items-end">
                  <label class="space-y-1.5">
                    <span class="block text-[13px] text-muted">Icon</span>
                    <span class="relative flex items-center">
                      <span class="pointer-events-none absolute left-3 text-aqua">
                        <LinkIcon icon={icon} />
                      </span>
                      <select
                        value={icon}
                        onChange={(event) => {
                          const value = event.currentTarget.value as NavLinkIcon;
                          setLink(index, (l) => ({ ...l, icon: value }));
                        }}
                        class={`${inputClass} appearance-none pr-8 pl-9`}
                      >
                        {(Object.keys(ICONS) as NavLinkIcon[]).map((key) => (
                          <option key={key} value={key}>
                            {ICONS[key].label}
                          </option>
                        ))}
                      </select>
                    </span>
                  </label>
                  <label class="space-y-1.5">
                    <span class="block text-[13px] text-muted">Label</span>
                    <input
                      ref={(el) => void labels.current.set(index, el)}
                      value={link.label}
                      placeholder="Store"
                      onInput={(event) => {
                        const label = event.currentTarget.value;
                        setLink(index, (l) => ({ ...l, label }));
                      }}
                      class={inputClass}
                    />
                  </label>
                  <label class="space-y-1.5">
                    <span class="block text-[13px] text-muted">Address</span>
                    <input
                      type="url"
                      spellcheck={false}
                      value={link.href}
                      placeholder="https://store.yourshow.com"
                      aria-invalid={Boolean(problem)}
                      aria-describedby={problem ? `nav-link-${index}-problem` : undefined}
                      onInput={(event) => {
                        const href = event.currentTarget.value.trim();
                        // The icon keeps following the address unless it was picked by hand.
                        setLink(index, (l) => ({
                          ...l,
                          href,
                          icon: !l.icon || l.icon === iconFor(l.href) ? iconFor(href) : l.icon
                        }));
                      }}
                      onBlur={() => setTouched((all) => new Set(all).add(index))}
                      class={`${inputClass} font-mono text-[13px]`}
                    />
                  </label>
                  <button
                    type="button"
                    class={`${quietButton} hover:text-iris hover:ring-iris`}
                    onClick={() => {
                      setLinks((all) => all.filter((_, i) => i !== index));
                      setLandOn(-1);
                    }}
                    aria-label={`Remove ${link.label || 'link'}`}
                  >
                    Remove
                  </button>
                </div>
                {problem && (
                  <p id={`nav-link-${index}-problem`} class="mt-2 text-[14px] text-iris">
                    {problem}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <button
        ref={add}
        type="button"
        class={quietButton}
        onClick={() => {
          setLinks((all) => [...all, { label: '', href: '', icon: 'external' }]);
          setLandOn(links.length);
        }}
      >
        Add a link
      </button>
    </Section>
  );
}
