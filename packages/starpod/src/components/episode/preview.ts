import { focusInto } from './focus';

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]';

/**
 * Open a clamped preview (`.ep-clamp-box`: the notes, the transcript).
 * `moveFocus` takes focus to the first control it reveals, or failing that
 * the section's heading.
 */
export function openPreview(box: HTMLElement, moveFocus: boolean) {
  const clamp = box.querySelector<HTMLElement>('[data-clamped]');
  if (!clamp) {
    return;
  }
  const fold = clamp.getBoundingClientRect().bottom;
  // The lines open under the reader, who stays where they are. On a short
  // screen the browser can be holding its place by what comes after the
  // preview, and would follow that down, thousands of pixels from the focus.
  const root = document.documentElement;
  root.style.setProperty('overflow-anchor', 'none');
  clamp.removeAttribute('data-clamped');
  // Only the preview's own groups: other things in it (the transcript's
  // jump markers) keep the hidden they were given.
  clamp
    .querySelectorAll<HTMLElement>('[hidden="until-found"]')
    .forEach((group) => group.removeAttribute('hidden'));
  box.querySelector<HTMLElement>('[data-ep-expand]')?.setAttribute('hidden', '');
  void clamp.offsetHeight;
  root.style.removeProperty('overflow-anchor');
  if (moveFocus) {
    const revealed = Array.from(
      clamp.querySelectorAll<HTMLElement>(FOCUSABLE)
    ).find((control) => control.getBoundingClientRect().top >= fold - 1);
    if (revealed) {
      revealed.focus();
    } else {
      focusInto(box.closest('section'));
    }
  }
}
