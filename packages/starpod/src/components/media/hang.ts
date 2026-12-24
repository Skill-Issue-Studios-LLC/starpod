const GAP = 12;
const EDGE = 8;

/**
 * For a popover's `beforetoggle`: hangs it from the button that opens it,
 * over the button, or under it where there is more room (`data-below`), with
 * their right edges in line. The buttons sit in the fixed island. Not with
 * anchor(): WebKit (26.4) moves a fixed popover off its fixed anchor by as
 * much as the page is scrolled.
 */
export function hangFromButton(event: ToggleEvent) {
  const pop = event.currentTarget as HTMLElement;
  const button = document.querySelector(`[popovertarget="${pop.id}"]`);
  if (event.newState !== 'open' || !button) {
    return;
  }
  const { bottom, right, top } = button.getBoundingClientRect();
  const under = innerHeight - bottom;
  const below = under > top;
  pop.toggleAttribute('data-below', below);
  pop.style.inset = below ? `${bottom + GAP}px auto auto auto` : `auto auto ${innerHeight - top + GAP}px auto`;
  pop.style.right = `${document.documentElement.clientWidth - right}px`;
  // Moved right by as much as it (100%) would pass the screen's left edge.
  pop.style.translate = `max(0px, calc(100% - ${right - EDGE}px))`;
  pop.style.setProperty('--room', `${Math.max(top, under) - GAP - EDGE}px`);
  // The button may move with the window; the menu does not follow it.
  const open = new AbortController();
  addEventListener('resize', () => pop.hidePopover(), { signal: open.signal });
  pop.addEventListener('beforetoggle', () => open.abort(), { once: true });
}
