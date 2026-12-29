import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/preact';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';
import SearchDialog from 'starpod/src/components/SearchDialog';
import { isSearchOpen } from 'starpod/src/components/state';
import type { SpokenAnswer } from 'starpod/src/components/transcript-search';
import { navigate } from 'astro:transitions/client';

vi.mock('astro:transitions/client', () => ({ navigate: vi.fn() }));

// The transcripts, answered by hand: each query waits for the test.
const asked = vi.hoisted(
  () =>
    new Map<
      string,
      { signal: AbortSignal; answer: (answer: SpokenAnswer | Promise<never>) => void }
    >()
);
vi.mock('starpod/src/components/transcript-search', () => ({
  searchTranscripts: (query: string, _: unknown, signal: AbortSignal) =>
    new Promise<SpokenAnswer>((answer) => asked.set(query, { signal, answer }))
}));

const episode = (n: number, title: string) => ({
  id: `episode-${n}`,
  title,
  description: 'About it',
  episodeNumber: `${n}`,
  episodeSlug: `slug-${n}`,
  episodeThumbnail: `/${n}.jpg`,
  people: []
});
const episodes = [episode(1, 'Ember Octane'), episode(2, 'Svelte Runes')];

async function type(query: string) {
  fireEvent.input(screen.getByPlaceholderText('Search episodes'), {
    target: { value: query }
  });
  await waitFor(() => expect(asked.has(query)).toBe(true));
  return asked.get(query)!;
}

const hit = (n: number, seconds: number, speaker?: string) => ({
  episode: episodes[n]!,
  seconds,
  speaker,
  line: [
    { text: 'We like ', mark: false },
    { text: 'ember', mark: true }
  ]
});

describe('SearchDialog with transcripts', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView ??= () => {};
    HTMLDialogElement.prototype.showModal ??= function (
      this: HTMLDialogElement
    ) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false;
    };
  });

  beforeEach(async () => {
    asked.clear();
    vi.mocked(navigate).mockClear();
    global.fetch = vi.fn().mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve(url === '/api/palette-people.json' ? [] : episodes)
      })
    );
    isSearchOpen.value = true;
    render(<SearchDialog />);
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
  });

  afterEach(() => {
    isSearchOpen.value = false;
  });

  it('lists moments last, and opens the episode at the time', async () => {
    const { answer } = await type('ember');
    await act(async () =>
      answer({ hits: [hit(0, 75, 'Grace Byte'), hit(1, 3723)] })
    );
    const group = await screen.findByRole('group', {
      name: 'Said in episodes'
    });
    const rows = within(group).getAllByRole('option');
    // The first is also an instant result: the moment is its own row.
    expect(screen.getAllByRole('option').slice(1)).toEqual(rows);
    expect(rows[0]).toHaveTextContent('1:15 Grace Byte: We like ember');
    expect(rows[0]!.querySelector('mark')).toHaveTextContent('ember');
    expect(rows[1]).toHaveTextContent('1:02:03 We like ember');
    expect(rows[0]).toHaveAttribute('href', '/slug-1?t=75');
    fireEvent.click(rows[1]!);
    expect(navigate).toHaveBeenCalledWith('/slug-2?t=3723');
  });

  it('cancels a query once it changes, and drops its answer', async () => {
    const first = await type('ember');
    const second = await type('ember oct');
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);
    await act(async () => second.answer({ hits: [hit(0, 75)] }));
    await act(async () => first.answer({ hits: [hit(1, 5)] }));
    const group = await screen.findByRole('group', {
      name: 'Said in episodes'
    });
    expect(within(group).getAllByRole('option')).toHaveLength(1);
    isSearchOpen.value = false;
    await waitFor(() => expect(second.signal.aborted).toBe(true));
  });

  it('keeps the last moments while the query goes on, and drops them for another', async () => {
    const { answer } = await type('zz');
    await act(async () => answer({ hits: [hit(0, 75)] }));
    await screen.findByRole('group', { name: 'Said in episodes' });
    const input = screen.getByPlaceholderText('Search episodes');
    fireEvent.input(input, { target: { value: 'zzz' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);

    fireEvent.input(input, { target: { value: 'yy' } });
    expect(screen.queryAllByRole('option')).toEqual([]);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('says the transcripts could not be searched, but not of a canceled query', async () => {
    const canceled = await type('zz');
    const { answer } = await type('zzz');
    await act(async () => canceled.answer(Promise.reject(new Error('aborted'))));
    expect(screen.getByText('Searching...')).toBeInTheDocument();

    await act(async () => answer(Promise.reject(new Error('offline'))));
    await waitFor(() =>
      expect(screen.getByRole('listbox')).toHaveTextContent(
        'The transcripts couldn’t be searched just now. Try your search again in a moment.'
      )
    );
    expect(screen.queryByText('Nothing found')).toBeNull();
  });

  it('says why a common word lists nothing', async () => {
    const { answer } = await type('zzz');
    await act(async () => answer({ hits: [], tooMany: true }));
    const group = await screen.findByRole('group', {
      name: 'Said in episodes'
    });
    expect(group).toHaveTextContent(
      'Most episodes say “zzz”. Add another word to narrow it down.'
    );
    expect(screen.queryByText('Nothing found')).toBeNull();
    // Not of a query typed since.
    const next = await type('zzz y');
    expect(screen.queryByText(/Most episodes/)).toBeNull();
    await act(async () => next.answer({ hits: [] }));
    expect(await screen.findByText('Nothing found')).toBeInTheDocument();
  });
});
