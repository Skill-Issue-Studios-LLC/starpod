import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let asked: Array<string>;
let answer: ((path: string) => unknown) | undefined;
let expire: () => void;

const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const times = (path: string) =>
  asked.filter((one) => one === path).length;
const episode = (id: string) => ({
  id,
  slug: id,
  title: id,
  audio: { src: `https://example.com/${id}.mp3`, type: 'audio/mpeg' }
});

beforeEach(() => {
  vi.resetModules();
  asked = [];
  answer = undefined;
  let deadlines: Array<AbortController> = [];
  expire = () => {
    deadlines.forEach((deadline) =>
      deadline.abort(new DOMException('late', 'TimeoutError'))
    );
    deadlines = [];
  };
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const deadline = new AbortController();
    deadlines.push(deadline);
    return deadline.signal;
  });
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
    asked.push(path);
    return answer
      ? Promise.resolve(Response.json(answer(path)))
      : new Promise((_, reject) =>
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal!.reason)
          )
        );
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('asks for a file once, however many read it', async () => {
  const { loadFile } = await import('starpod/src/components/load-file');
  answer = () => ['one'];
  expect(await Promise.all([loadFile('/a.json'), loadFile('/a.json')])).toEqual([
    ['one'],
    ['one']
  ]);
  expect(await loadFile('/a.json')).toEqual(['one']);
  expect(asked).toEqual(['/a.json']);
  expect(AbortSignal.timeout).toHaveBeenCalledExactlyOnceWith(10_000);
});

it('fails everyone waiting on a file that never answers, then asks again', async () => {
  const { loadFile } = await import('starpod/src/components/load-file');
  const waiting = Promise.allSettled([loadFile('/a.json'), loadFile('/a.json')]);
  expire();
  expect((await waiting).map(({ status }) => status)).toEqual([
    'rejected',
    'rejected'
  ]);
  answer = () => ['late'];
  expect(await loadFile('/a.json')).toEqual(['late']);
  expect(asked).toEqual(['/a.json', '/a.json']);
});

it('asks again for search files that never answered', async () => {
  const { loadPaletteEpisodes, loadPalettePeople } =
    await import('starpod/src/components/palette-episodes');
  const waiting = Promise.allSettled([loadPaletteEpisodes(), loadPalettePeople()]);
  expire();
  await waiting;
  answer = (path) => [path];
  expect(await loadPaletteEpisodes()).toEqual(['/api/palette.json']);
  expect(await loadPalettePeople()).toEqual(['/api/palette-people.json']);
});

it('asks again for timed lines that never answered', async () => {
  const { loadCues } = await import('starpod/src/components/media/cue-cache');
  const waiting = loadCues('stalled');
  expire();
  expect(await waiting).toEqual([]);
  answer = () => [{ s: 1, t: 'Hello' }];
  expect(await loadCues('stalled')).toEqual([{ s: 1, t: 'Hello' }]);
});

it('asks again on Play for chapters that never answered', async () => {
  const { currentEpisode, isPlaying } =
    await import('starpod/src/components/state');
  const { chapters } = await import('starpod/src/components/media/chapters');
  currentEpisode.value = episode('stalled');
  expire();
  await settled();
  answer = () => ({ chapters: [{ startTime: 0, title: 'One' }] });
  isPlaying.value = true;
  await vi.waitFor(() =>
    expect(chapters.value).toEqual([{ start: 0, title: 'One' }])
  );
  expect(times('/api/chapters/stalled.json')).toBe(2);
});

it('asks again for a shelf that never answered, once the card opens again', async () => {
  const { currentEpisode, islandHome } =
    await import('starpod/src/components/state');
  const { mountBoard, nextEpisode } =
    await import('starpod/src/components/media/board');
  currentEpisode.value = episode('playing');
  const board = mountBoard(document.createElement('div'));
  islandHome.value = 'card';
  await vi.waitFor(() => expect(times('/api/shelf.json')).toBe(1));
  expire();
  await settled();
  expect(times('/api/shelf.json')).toBe(1);

  answer = () => [episode('shelved')];
  islandHome.value = 'dock';
  islandHome.value = 'card';
  await vi.waitFor(() => expect(nextEpisode()?.id).toBe('shelved'));
  expect(times('/api/shelf.json')).toBe(2);
  board.stop();
});
