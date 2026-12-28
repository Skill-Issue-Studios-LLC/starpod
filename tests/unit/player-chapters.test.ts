import { afterEach, expect, it, vi } from 'vitest';

import { chapters } from 'starpod/src/components/media/chapters';
import { currentEpisode, isPlaying } from 'starpod/src/components/state';

afterEach(() => vi.unstubAllGlobals());

const episode = (slug: string) => ({
  id: slug,
  slug,
  title: slug,
  audio: { src: `https://example.com/${slug}.mp3`, type: 'audio/mpeg' }
});
const titles = () => chapters.value.map(({ title }) => title);

it('asks again on Play for chapters that failed to load, and once when they did', async () => {
  const fetch = vi.fn(async (_url: string) => new Response('', { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  currentEpisode.value = episode('retried');
  isPlaying.value = true;
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve));
  expect(titles()).toEqual([]);

  fetch.mockImplementation(async () =>
    Response.json({ chapters: [{ startTime: 0, title: 'One' }, { startTime: 60, title: 'Two' }] })
  );
  isPlaying.value = false;
  isPlaying.value = true;
  await vi.waitFor(() => expect(titles()).toEqual(['One', 'Two']));
  isPlaying.value = false;
  expect(titles()).toEqual(['One', 'Two']);
  isPlaying.value = true;
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('drops chapters that arrive after the episode has changed', async () => {
  let answer = (_: Response) => {};
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('slow')
      ? new Promise<Response>((resolve) => (answer = resolve))
      : Response.json({ chapters: [] })
  );
  currentEpisode.value = episode('slow');
  currentEpisode.value = episode('next');
  answer(Response.json({ chapters: [{ startTime: 0, title: 'Late' }] }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(titles()).toEqual([]);
});
