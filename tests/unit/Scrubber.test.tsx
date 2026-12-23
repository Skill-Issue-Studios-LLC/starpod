import { act, fireEvent, render, screen } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';

const answers = new Map<string, (cues: Array<{ s: number; t: string; n?: string }>) => void>();
vi.mock('starpod/src/components/media/cue-cache', () => ({
  loadCues: vi.fn((slug: string) => new Promise((resolve) => answers.set(slug, resolve))),
  cueIndexAt: () => 0
}));
vi.mock('starpod/src/components/media/engine', () => ({ seek: vi.fn(), skip: vi.fn() }));

import { seek, skip } from 'starpod/src/components/media/engine';
import { chapters } from 'starpod/src/components/media/chapters';
import Scrubber, { ChapterTicks } from 'starpod/src/components/media/Scrubber';
import { mediaDuration } from 'starpod/src/components/state';

const episode = (slug: string) => ({
  id: slug,
  slug,
  title: `Episode ${slug}`,
  audio: { src: `${slug}.mp3`, type: 'audio/mpeg' },
  episodeNumber: '1'
});

/** Touch the track: on touch the preview follows the finger. */
function preview(input: HTMLInputElement) {
  input.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 10 }) as DOMRect;
  fireEvent.pointerDown(input, { pointerType: 'touch', clientX: 5 });
}

describe('Scrubber', () => {
  it("previews the line under the finger from the episode's transcript", async () => {
    const { container } = render(<Scrubber duration={100} episode={episode('a')} time={0} />);
    const input = container.querySelector('input')!;
    fireEvent.pointerEnter(input);
    await act(async () => answers.get('a')!([{ s: 0, t: 'A line from A', n: 'Host' }]));
    preview(input);
    expect(screen.getByText('A line from A')).toBeInTheDocument();
  });

  it("trails the original player's ship particles beside the track, hidden from assistive technology", () => {
    const { container } = render(<Scrubber duration={100} episode={episode('d')} time={40} />);
    const particles = container.querySelector('input + .ship-particles')!;
    expect(particles.getAttribute('aria-hidden')).toBe('true');
    expect(particles.children).toHaveLength(5);
  });

  it('marks where chapters begin, and names the one under the finger', () => {
    mediaDuration.value = 200;
    chapters.value = [
      { start: 0, title: 'First' },
      { start: 50, title: 'Second' },
      { start: 400, title: 'Past the end of this file' }
    ];
    const { container } = render(
      <>
        <Scrubber duration={200} episode={episode('g')} time={10} />
        <ChapterTicks episode={episode('g')} />
      </>
    );
    const ticks = [...container.querySelectorAll<HTMLElement>('.chapter-tick')];
    expect(ticks.map(({ style }) => style.left)).toEqual(['25%']);
    const input = container.querySelector('input')!;
    expect(input.getAttribute('aria-valuetext')).toMatch(/First$/);
    input.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 10 }) as DOMRect;
    fireEvent.pointerDown(input, { pointerType: 'touch', clientX: 60 });
    expect(screen.getByText('Second')).toBeInTheDocument();
    chapters.value = [];
    mediaDuration.value = 0;
  });

  it('drops cues that arrive after the episode has changed', async () => {
    const { container, rerender } = render(<Scrubber duration={100} episode={episode('b')} time={0} />);
    const input = container.querySelector('input')!;
    fireEvent.pointerEnter(input);
    rerender(<Scrubber duration={100} episode={episode('c')} time={0} />);
    await act(async () => answers.get('b')!([{ s: 0, t: 'A line from B', n: 'Host' }]));
    preview(input);
    expect(screen.queryByText('A line from B')).toBeNull();
  });

  it('moves five seconds an arrow, and leaves Alt with one to the browser', () => {
    const { container } = render(<Scrubber duration={100} episode={episode('f')} time={10} />);
    const input = container.querySelector('input')!;
    expect(fireEvent.keyDown(input, { key: 'ArrowRight' })).toBe(false);
    expect(fireEvent.keyDown(input, { key: 'ArrowDown' })).toBe(false);
    expect(fireEvent.keyDown(input, { key: 'ArrowLeft', altKey: true })).toBe(true);
    expect(fireEvent.keyDown(input, { key: 'Home' })).toBe(true);
    expect(vi.mocked(skip).mock.calls).toEqual([[5], [-5]]);
  });

  it('seeks by touch on a tap or a move along the track, never on one that scrolls the page', () => {
    vi.mocked(seek).mockClear();
    const { container } = render(<Scrubber duration={100} episode={episode('e')} time={10} />);
    const input = container.querySelector('input')!;
    input.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 10 }) as DOMRect;
    const finger = (type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel', x: number, y = 5) =>
      fireEvent[type](input, { pointerType: 'touch', clientX: x, clientY: y });
    // The browser moves the slider as soon as it is touched.
    const slide = (value: number) => fireEvent.input(input, { target: { value: String(value) } });

    finger('pointerDown', 70);
    slide(70);
    expect(input.value).toBe('10');
    finger('pointerMove', 72, 25);
    finger('pointerCancel', 72, 25);
    expect(seek).not.toHaveBeenCalled();

    finger('pointerDown', 50);
    slide(50);
    finger('pointerUp', 50);
    expect(vi.mocked(seek).mock.calls).toEqual([[50]]);

    finger('pointerDown', 50);
    slide(51);
    finger('pointerMove', 80);
    slide(80);
    expect(vi.mocked(seek).mock.calls).toEqual([[50], [80]]);
    // Taken away after all: back where it was.
    finger('pointerCancel', 80);
    expect(seek).toHaveBeenLastCalledWith(10);
  });

  it.each([
    ['lifted', 'pointerUp', false],
    ['taken away', 'pointerCancel', true],
    ['lifted after a drag', 'pointerUp', true]
  ] as const)('leaves the next episode where it is when a finger on the last one is %s', (_, end, drags) => {
    const { container, rerender } = render(<Scrubber duration={200} episode={episode('g')} time={190} />);
    const input = container.querySelector('input')!;
    input.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 10 }) as DOMRect;
    const finger = (type: 'pointerDown' | 'pointerMove' | typeof end, x: number) =>
      fireEvent[type](input, { pointerType: 'touch', clientX: x, clientY: 5 });
    finger('pointerDown', 60);
    if (drags) {
      finger('pointerMove', 80);
    }
    fireEvent.input(input, { target: { value: '120' } });
    vi.mocked(seek).mockClear();

    rerender(<Scrubber duration={200} episode={episode('h')} time={3} />);
    finger('pointerMove', 90);
    fireEvent.input(input, { target: { value: '180' } });
    expect(input.value).toBe('3');
    finger(end, 90);
    expect(seek).not.toHaveBeenCalled();

    // The next touch is the new episode's own.
    finger('pointerDown', 20);
    fireEvent.input(input, { target: { value: '40' } });
    fireEvent.pointerUp(input, { pointerType: 'touch', clientX: 20, clientY: 5 });
    expect(vi.mocked(seek).mock.calls).toEqual([[40]]);
  });
});
