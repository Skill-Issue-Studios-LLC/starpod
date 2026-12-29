import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let asked: Array<string>;
let answer: ((path: string) => unknown) | undefined;
let send: ReadableStreamDefaultController<Uint8Array> | undefined;

const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1000);
const expire = () => seconds(10);
const times = (path: string) =>
  asked.filter((one) => one === path).length;
const episode = (id: string) => ({
  id,
  slug: id,
  title: id,
  audio: { src: `https://example.com/${id}.mp3`, type: 'audio/mpeg' }
});

/** A response whose headers have arrived, and whose body comes through `send`. */
const partly = (signal?: AbortSignal | null) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        send = controller;
        signal?.addEventListener('abort', () => controller.error(signal.reason));
      }
    })
  );

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // Fake timers don't reach AbortSignal.timeout().
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const late = new AbortController();
    setTimeout(() => late.abort(), ms);
    return late.signal;
  });
  asked = [];
  answer = undefined;
  send = undefined;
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
  vi.useRealTimers();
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
});

it('fails everyone waiting on a file that never answers, then asks again', async () => {
  const { loadFile } = await import('starpod/src/components/load-file');
  const waiting = Promise.allSettled([loadFile('/a.json'), loadFile('/a.json')]);
  await expire();
  expect((await waiting).map(({ status }) => status)).toEqual([
    'rejected',
    'rejected'
  ]);
  answer = () => ['late'];
  expect(await loadFile('/a.json')).toEqual(['late']);
  expect(asked).toEqual(['/a.json', '/a.json']);
});

it('fails everyone waiting on a file that holds no list, then asks again', async () => {
  const { loadFile } = await import('starpod/src/components/load-file');
  for (const body of [{}, null, { chapters: [] }]) {
    answer = () => body;
    const waiting = await Promise.allSettled([
      loadFile('/a.json'),
      loadFile('/a.json')
    ]);
    expect(waiting.map(({ status }) => status)).toEqual([
      'rejected',
      'rejected'
    ]);
  }
  answer = () => [];
  expect(await loadFile('/a.json')).toEqual([]);
  expect(await loadFile('/a.json')).toEqual([]);
  expect(times('/a.json')).toBe(4);
});

it('waits for headers for 10 seconds', async () => {
  const { loadFile } = await import('starpod/src/components/load-file');
  const failed = vi.fn();
  loadFile('/a.json').catch(failed);
  await seconds(9.9);
  expect(failed).not.toHaveBeenCalled();
  await seconds(0.1);
  expect(failed).toHaveBeenCalledOnce();
});

it('waits for a slow file for as long as it keeps arriving', async () => {
  const { loadFile } = await import('starpod/src/components/load-file');
  vi.stubGlobal('fetch', async (_path: string, init?: RequestInit) => {
    await new Promise((resolve) => setTimeout(resolve, 9000));
    return partly(init?.signal);
  });
  const file = loadFile('/a.json');
  file.catch(() => {});
  await seconds(9);
  for (const part of new TextEncoder().encode('["é"]')) {
    await seconds(9);
    send!.enqueue(Uint8Array.of(part));
  }
  await seconds(9);
  send!.close();
  expect(await file).toEqual(['é']);
});

it('gives up on a file that stops halfway, then asks again', async () => {
  const { loadFile } = await import('starpod/src/components/load-file');
  const fetch = vi.fn(async (_path: string, init?: RequestInit) =>
    partly(init?.signal)
  );
  vi.stubGlobal('fetch', fetch);
  const failed = vi.fn();
  loadFile('/a.json').catch(failed);
  await seconds(9);
  send!.enqueue(new TextEncoder().encode('["ha'));
  await seconds(9.9);
  expect(failed).not.toHaveBeenCalled();
  await seconds(0.1);
  expect(failed).toHaveBeenCalledOnce();

  fetch.mockResolvedValue(Response.json(['whole']));
  expect(await loadFile('/a.json')).toEqual(['whole']);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('asks again for search files that never answered', async () => {
  const { loadPaletteEpisodes, loadPalettePeople } =
    await import('starpod/src/components/palette-episodes');
  const waiting = Promise.allSettled([loadPaletteEpisodes(), loadPalettePeople()]);
  await expire();
  await waiting;
  answer = (path) => [path];
  expect(await loadPaletteEpisodes()).toEqual(['/api/palette.json']);
  expect(await loadPalettePeople()).toEqual(['/api/palette-people.json']);
});

it('asks again for timed lines that never answered', async () => {
  const { loadCues } = await import('starpod/src/components/media/cue-cache');
  const waiting = loadCues('stalled');
  await expire();
  expect(await waiting).toEqual([]);
  answer = () => [{ s: 1, t: 'Hello' }];
  expect(await loadCues('stalled')).toEqual([{ s: 1, t: 'Hello' }]);
});

it('asks again on Play for chapters that never answered', async () => {
  const { currentEpisode, isPlaying } =
    await import('starpod/src/components/state');
  const { chapters } = await import('starpod/src/components/media/chapters');
  currentEpisode.value = episode('stalled');
  await expire();
  answer = () => ({ chapters: [{ startTime: 0, title: 'One' }] });
  isPlaying.value = true;
  await vi.waitFor(() =>
    expect(chapters.value).toEqual([{ start: 0, title: 'One' }])
  );
  expect(times('/api/chapters/stalled.json')).toBe(2);
});

it.each([{}, { chapters: {} }])(
  'asks again on Play for chapters that came as %j',
  async (body) => {
    const { currentEpisode, isPlaying } =
      await import('starpod/src/components/state');
    const { chapters } = await import('starpod/src/components/media/chapters');
    answer = () => body;
    currentEpisode.value = episode('odd');
    await seconds(0);
    expect(chapters.value).toEqual([]);
    answer = () => ({ chapters: [{ startTime: 0, title: 'One' }] });
    isPlaying.value = true;
    await vi.waitFor(() =>
      expect(chapters.value).toEqual([{ start: 0, title: 'One' }])
    );
    expect(times('/api/chapters/odd.json')).toBe(2);
  }
);

it('asks again for a shelf that never answered, once the card opens again', async () => {
  const { currentEpisode, islandHome } =
    await import('starpod/src/components/state');
  const { mountBoard, nextEpisode } =
    await import('starpod/src/components/media/board');
  currentEpisode.value = episode('playing');
  const board = mountBoard(document.createElement('div'));
  islandHome.value = 'card';
  await vi.waitFor(() => expect(times('/api/shelf.json')).toBe(1));
  await expire();
  expect(times('/api/shelf.json')).toBe(1);

  answer = () => [episode('shelved')];
  islandHome.value = 'dock';
  islandHome.value = 'card';
  await vi.waitFor(() => expect(nextEpisode()?.id).toBe('shelved'));
  expect(times('/api/shelf.json')).toBe(2);
  board.stop();
});
