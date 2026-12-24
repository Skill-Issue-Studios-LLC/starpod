import { expect, it, vi } from 'vitest';

import { hangFromButton } from 'starpod/src/components/media/hang';

it('closes with the window resizing only while it is open', () => {
  document.body.innerHTML = '<button popovertarget="menu"></button><div id="menu"></div>';
  const pop = document.querySelector<HTMLElement>('#menu')!;
  const hidePopover = (pop.hidePopover = vi.fn());
  pop.addEventListener('beforetoggle', (event) => hangFromButton(event as ToggleEvent));
  const toggle = (newState: string) =>
    pop.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState }));

  toggle('open');
  toggle('closed');
  toggle('open');
  toggle('closed');
  window.dispatchEvent(new Event('resize'));
  expect(hidePopover).not.toHaveBeenCalled();

  toggle('open');
  window.dispatchEvent(new Event('resize'));
  expect(hidePopover).toHaveBeenCalledTimes(1);
});
