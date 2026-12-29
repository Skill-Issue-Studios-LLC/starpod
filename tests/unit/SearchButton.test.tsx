import { fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SearchButton from 'starpod/src/components/SearchButton';
import { isSearchOpen } from 'starpod/src/components/state';

describe('SearchButton', () => {
  beforeEach(() => {
    isSearchOpen.value = false;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['pointed at', fireEvent.pointerEnter],
    ['focused', fireEvent.focus]
  ])("fetches the palette's people and episodes once %s", async (_, intent) => {
    // A fresh module graph, so nothing has loaded them yet.
    vi.resetModules();
    const { default: FreshButton } =
      await import('starpod/src/components/SearchButton');
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      json: async () => []
    }));
    vi.stubGlobal('fetch', fetchMock);
    render(<FreshButton />);
    expect(fetchMock).not.toHaveBeenCalled();

    intent(screen.getByRole('button'));
    intent(screen.getByRole('button'));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/palette-people.json',
      '/api/palette.json'
    ]);
  });

  it('leaves it to the palette to say that the search failed to load', async () => {
    vi.resetModules();
    // Not a vi.fn(), which would handle the rejection itself.
    let asked = 0;
    const loadNotesSearch = () => {
      asked++;
      return Promise.reject(new Error('Offline'));
    };
    vi.doMock('starpod/src/components/notes-search', () => ({ loadNotesSearch }));
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Offline'))));
    const { default: FreshButton } =
      await import('starpod/src/components/SearchButton');
    render(<FreshButton />);

    // Vitest fails the run if a rejection goes unhandled.
    fireEvent.focus(screen.getByRole('button'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(asked).toBe(1);
    vi.doUnmock('starpod/src/components/notes-search');
  });

  it('renders the rail search with its shortcut', () => {
    render(<SearchButton />);

    const button = screen.getByRole('button');
    expect(button).toHaveAttribute('aria-label', 'Search episodes (⌘K)');
    expect(screen.getByText('Search episodes')).toBeInTheDocument();
    expect(screen.getByText('⌘K')).toBeInTheDocument();
    // The palette grows out of whichever trigger is on screen.
    expect(button).toHaveAttribute('data-search-trigger');
  });

  it('opens search dialog when clicked', () => {
    render(<SearchButton />);
    fireEvent.click(screen.getByRole('button'));
    expect(isSearchOpen.value).toBe(true);
  });

  it('renders as a tab for the phone tab bar', () => {
    render(<SearchButton variant="tab" />);

    const button = screen.getByRole('button', { name: 'Search episodes' });
    expect(screen.getByText('Search')).toBeInTheDocument();
    expect(button).toHaveAttribute('data-search-trigger');
    fireEvent.click(button);
    expect(isSearchOpen.value).toBe(true);
  });
});
