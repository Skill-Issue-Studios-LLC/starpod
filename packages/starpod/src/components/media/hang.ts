const GAP = 12;

let frame = 0;

/**
 * For a popover's `beforetoggle`: hangs it from the button that opens it,
 * over the button, or under it where there is more room (`data-below`), with
 * their right edges in line. While open it follows the button, which moves
 * with the window, the sidebar and the island's journeys, and it closes if the
 * button goes. Not with anchor(): WebKit (26.4) moves a fixed popover off its
 * fixed anchor by as much as the page is scrolled.
 */
export function hangFromButton(event: ToggleEvent) {
  const pop = event.currentTarget as HTMLElement;
  const button = document.querySelector(`[popovertarget="${pop.id}"]`);
  cancelAnimationFrame(frame);
  if (event.newState !== 'open' || !button) {
    return;
  }
  let placed = '';
  const place = () => {
    const { bottom, right, top, width } = button.getBoundingClientRect();
    if (!width) {
      pop.hidePopover();
      return;
    }
    const below = innerHeight - bottom > top;
    const x = `${document.documentElement.clientWidth - right}px`;
    const inset = below ? `${bottom + GAP}px ${x} auto auto` : `auto ${x} ${innerHeight - top + GAP}px auto`;
    if (inset !== placed) {
      placed = inset;
      pop.style.inset = inset;
      pop.toggleAttribute('data-below', below);
    }
    frame = requestAnimationFrame(follow);
  };
  // A popover taken out of the page closes without a `beforetoggle`.
  const follow = () => pop.isConnected && place();
  place();
}
