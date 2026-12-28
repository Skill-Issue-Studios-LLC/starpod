import { vi } from 'vitest';

/** Everything waiting on a promise runs, as it does between two of a browser's tasks. */
export const settled = () => new Promise<void>((done) => setImmediate(done));

const named = (name: string) => Object.assign(new Error(name), { name });

/**
 * A media element for jsdom, which has none. It keeps the HTML spec's order:
 * what script asks for holds at once, its events and play() promises come
 * later as tasks (deliver()), and a new source drops the last one's. The test
 * is its network and its clock: a source arrives, fails or plays on only when
 * told to.
 *
 * https://html.spec.whatwg.org/multipage/media.html
 */
export class FakeMedia {
  element!: HTMLVideoElement;
  error: { code: number } | null = null;
  paused = true;
  ready = false;
  seeking = false;
  time = 0;

  private currentSrc = '';
  /** Nothing to load: the element was made, or left, without a source. */
  private empty = true;
  private plays: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  /** Where a source still loading was told to start. */
  private start = 0;
  private tasks: Array<{ event: string; run?: () => void; settles?: () => void }> = [];

  /** `lengthOf`: how long the file at an address is, in seconds. */
  constructor(private lengthOf: (src: string) => number) {}

  get src() {
    return this.element?.getAttribute('src') ?? '';
  }

  get duration() {
    return this.ready ? this.lengthOf(this.currentSrc) : NaN;
  }

  get ended() {
    return this.ready && this.time >= this.duration;
  }

  /** Events the page has yet to hear. */
  get waiting() {
    return this.tasks.length > 0;
  }

  /** Stand in for the <video> that `make` creates. */
  async within<T>(make: () => T | Promise<T>): Promise<T> {
    const create = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
      const element = create(tag, options);
      if (tag === 'video') {
        this.become(element as HTMLVideoElement);
      }
      return element;
    });
    try {
      return await make();
    } finally {
      spy.mockRestore();
    }
  }

  private become(element: HTMLVideoElement) {
    this.element = element;
    Object.assign(element, {
      load: () => this.load(),
      pause: () => this.pause(),
      play: () => this.play()
    });
    Object.defineProperties(element, {
      currentSrc: { get: () => this.currentSrc },
      currentTime: { get: () => (this.ready ? this.time : this.start), set: (to: number) => this.seek(to) },
      duration: { get: () => this.duration },
      ended: { get: () => this.ended },
      error: { get: () => this.error },
      paused: { get: () => this.paused },
      readyState: { get: () => (this.ready ? 4 : 0) },
      seeking: { get: () => this.seeking },
      src: {
        get: () => this.src,
        set: (src: string) => {
          element.setAttribute('src', src);
          this.load();
        }
      }
    });
  }

  private queue(event: string, run?: () => void, settles?: () => void) {
    this.tasks.push({ event, run, settles });
  }

  /** Takes the play() promises made so far, to settle them all. */
  private takePlays(error?: Error) {
    const plays = this.plays.splice(0);
    return () => plays.forEach(({ resolve, reject }) => (error ? reject(error) : resolve()));
  }

  private load() {
    const dropped = this.tasks.splice(0);
    dropped.forEach(({ settles }) => settles?.());
    if (!this.empty) {
      this.queue('emptied');
      if (!this.paused) {
        this.paused = true;
        this.takePlays(named('AbortError'))();
      }
      if (this.ready && this.time) {
        this.queue('timeupdate');
      }
    }
    this.empty = !this.src;
    this.currentSrc = this.src || this.currentSrc;
    Object.assign(this, { error: null, ready: false, seeking: false, start: 0, time: 0 });
  }

  private play(): Promise<void> {
    if (this.error) {
      return Promise.reject(named('NotSupportedError'));
    }
    if (this.ended) {
      this.seek(0);
    }
    const played = new Promise<void>((resolve, reject) => this.plays.push({ resolve, reject }));
    if (this.paused) {
      this.paused = false;
      this.queue('play');
      if (!this.ready) {
        this.queue('waiting');
      }
    }
    if (this.ready) {
      this.queue('playing', undefined, this.takePlays());
    }
    return played;
  }

  /** Paused, by the page or by the browser's own controls. */
  pause() {
    if (!this.paused) {
      this.paused = true;
      this.queue('timeupdate');
      const aborted = this.takePlays(named('AbortError'));
      this.queue('pause', undefined, () => {
        aborted();
        this.settleClock();
      });
    }
  }

  /** WebKit's clock moves a little more once its pause event is out. */
  private settleClock() {
    if (this.ready && this.paused) {
      this.time = Math.min(this.duration, this.time + 0.01);
    }
  }

  /** Sent to a time, by the page or by the browser's own controls. */
  seek(to: number) {
    if (!this.ready) {
      this.start = to;
      return;
    }
    this.time = Math.max(0, Math.min(this.duration, to));
    this.seeking = true;
    this.queue('seeking');
  }

  /** The network brings what the element waits for: its source, or the place it was sent to. */
  arrive() {
    if (this.seeking) {
      this.land();
    } else if (this.src && !this.ready && !this.error) {
      this.ready = true;
      this.queue('durationchange');
      this.queue('loadedmetadata');
      if (this.start) {
        this.seek(this.start);
      }
      this.queue('loadeddata');
      this.queue('canplay');
      if (!this.paused) {
        this.queue('playing', undefined, this.takePlays());
      }
    }
  }

  private land() {
    this.seeking = false;
    this.queue('timeupdate');
    this.queue('seeked');
    this.finish();
  }

  /** The source fails for good. */
  fail() {
    this.error = { code: 4 };
    this.queue('error', undefined, this.takePlays(named('NotSupportedError')));
  }

  /** Plays on for a second. False when it stood still. */
  second() {
    if (!this.ready || this.paused || this.error) {
      return false;
    }
    if (this.seeking) {
      this.land();
    }
    if (this.ended) {
      return false;
    }
    this.time = Math.min(this.duration, this.time + 1);
    if (!this.ended) {
      this.queue('timeupdate');
    }
    this.finish();
    return true;
  }

  private finish() {
    if (this.ended && !this.paused) {
      this.queue('timeupdate');
      this.queue('pause', () => (this.paused = true));
      this.queue('ended');
    }
  }

  /** The page hears of everything that has happened, one task at a time. */
  async deliver() {
    await settled();
    let left = 100;
    for (let task = this.tasks.shift(); task; task = this.tasks.shift()) {
      if (!left--) {
        throw new Error('the player never comes to rest');
      }
      task.run?.();
      this.element.dispatchEvent(new Event(task.event));
      task.settles?.();
      await settled();
    }
  }
}

/**
 * hls.js, which the engine imports the first time a stream needs it. The
 * import waits for `arrive()`: its default export is a promise until then,
 * which `import('hls.js').then((module) => module.default)` waits for. (Held
 * back in vi.doMock's factory instead, a second import gets the real one.)
 */
export class FakeHlsModule {
  arrived = false;
  private arrival = Promise.withResolvers<void>();
  readonly default = this.arrival.promise.then(() => this.library());
  private attached: ((event: string, data: { fatal: boolean }) => void) | null = null;

  constructor(private media: FakeMedia) {}

  arrive() {
    this.arrived = true;
    this.arrival.resolve();
  }

  /** The stream fails for good, if one is playing: hls.js says so, and the element does not. */
  fail() {
    const { attached } = this;
    attached?.('hlsError', { fatal: true });
    return Boolean(attached);
  }

  private library() {
    const { media } = this;
    const attach = (listener: typeof this.attached) => (this.attached = listener);
    return class {
      static Events = { ERROR: 'hlsError' };
      static isSupported = () => true;
      private failed: (event: string, data: { fatal: boolean }) => void = () => {};
      private url = '';
      on(_event: string, failed: (event: string, data: { fatal: boolean }) => void) {
        this.failed = failed;
      }
      loadSource(src: string) {
        this.url = `blob:${src}`;
      }
      attachMedia() {
        attach(this.failed);
        media.element.src = this.url;
      }
      destroy() {
        attach(null);
        if (media.src === this.url) {
          media.element.removeAttribute('src');
          media.element.load();
        }
      }
    };
  }
}
