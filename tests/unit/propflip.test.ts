import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fling,
  flip,
  flipFrom,
  flipLayout,
  flyTo,
  hold,
  registerFlipTargets,
  slomo
} from 'starpod/src/motion/propflip';

describe('slomo', () => {
  afterEach(() => document.documentElement.style.removeProperty('--slomo'));

  it('keeps 0 under reduced motion, so waits timed to transitions end at once', () => {
    document.documentElement.style.setProperty('--slomo', '0');
    expect(slomo()).toBe(0);
  });

  it('scales by the page value', () => {
    document.documentElement.style.setProperty('--slomo', '2');
    expect(slomo()).toBe(2);
  });

  it('runs at normal speed when nothing sets it', () => {
    expect(slomo()).toBe(1);
  });
});

// A box whose rect is whatever the test says it is right now.
function box(rect: { left: number; top: number }, log?: string[], name = '') {
  const el = document.createElement('div');
  el.getBoundingClientRect = () => {
    log?.push(`measure ${name}`);
    return { ...rect, width: 100, height: 50 } as DOMRect;
  };
  document.body.append(el);
  return { el, rect };
}

describe('flipLayout registrations', () => {
  const off: Array<() => void> = [];
  afterEach(() => {
    off.splice(0).forEach((unregister) => unregister());
    document.body.replaceChildren();
  });

  it('runs a settle after the change and before the boxes are measured again', () => {
    const log: string[] = [];
    const card = box({ left: 0, top: 0 }, log, 'card');
    off.push(
      registerFlipTargets(() => [card.el], {
        settle: () => {
          log.push('settle');
          // The size the feature derives from the new layout.
          card.rect.top = 40;
        }
      })
    );

    const moves = flipLayout(() => {
      log.push('mutate');
    });

    expect(log).toEqual(['measure card', 'mutate', 'settle', 'measure card']);
    // The move is measured from the settled box, not a stale one.
    expect(moves.map((m) => m.last.top)).toEqual([40]);
  });

  it('changes nothing for a registration without options', () => {
    const log: string[] = [];
    const card = box({ left: 0, top: 0 }, log, 'card');
    off.push(registerFlipTargets(() => [card.el]));

    const moves = flipLayout(() => {
      log.push('mutate');
      card.rect.left = 30;
    });

    expect(log).toEqual(['measure card', 'mutate', 'measure card']);
    expect(moves.map((m) => m.last.left)).toEqual([30]);
  });

  it("measures a viewport registration's boxes in the viewport, the rest against the frame", () => {
    const frame = box({ left: 200, top: 0 });
    const inColumn = box({ left: 210, top: 0 });
    const held = box({ left: 210, top: 0 });
    off.push(registerFlipTargets(() => [inColumn.el]));
    off.push(registerFlipTargets(() => [held.el], { viewport: true }));

    const moves = flipLayout(
      () => {
        inColumn.rect.top = 10;
        held.rect.top = 10;
      },
      { frame: () => frame.el }
    );

    const last = new Map(moves.map((m) => [m.el, m.last]));
    expect(last.get(inColumn.el)!.left).toBe(10);
    expect(last.get(held.el)!.left).toBe(210);
  });
});

describe('flip commit', () => {
  afterEach(() => document.body.replaceChildren());

  it('holds only the flip while it writes the lie: what --also lists keeps running', () => {
    const card = box({ left: 0, top: 0 });
    // What the element's transition is each time the lie or the play is written.
    const seen: Array<[string, string]> = [];
    const setProperty = card.el.style.setProperty.bind(card.el.style);
    card.el.style.setProperty = (name: string, value: string | null) => {
      if (name === '--tx') {
        seen.push([value ?? '', card.el.style.transition]);
      }
      setProperty(name, value);
    };

    const moves = flip([card.el], () => {
      card.rect.left = 40;
    });

    expect(moves).toHaveLength(1);
    // The lie (-40) is written under the element's own --also list, never
    // `transition: none`, which would cancel a layout transition the update
    // started; the play (0) under its full list again.
    expect(seen).toEqual([
      ['-40', 'var(--also, visibility 0s)'],
      ['0', '']
    ]);
  });

  it('resets a held box with transitions off under data-motion="reduce"', () => {
    const card = box({ left: 0, top: 0 });
    card.el.style.setProperty('--tx', '-40');
    const seen: Array<[string, string]> = [];
    const setProperty = card.el.style.setProperty.bind(card.el.style);
    card.el.style.setProperty = (name: string, value: string | null) => {
      if (name === '--tx') {
        seen.push([value ?? '', card.el.style.transition]);
      }
      setProperty(name, value);
    };
    document.documentElement.dataset.motion = 'reduce';
    try {
      expect(flip([card.el])).toEqual([]);
    } finally {
      delete document.documentElement.dataset.motion;
    }
    expect(seen).toEqual([['0', 'none']]);
    expect(card.el.style.transition).toBe('');
  });
});

describe('carrying speed', () => {
  // jsdom runs no transitions: each box says what is running on it, linearly.
  type Running = { name: string; from: number; to: number; ms: number; at: number };
  class FakeEffect {
    constructor(
      public target: unknown,
      public frames: unknown,
      public timing: { duration: number },
      public owner?: { currentTime: number }
    ) {}
    getTiming = () => this.timing;
    getKeyframes = () => this.frames;
    getComputedTiming = () => ({
      progress: Math.min(1, Math.max(0, this.owner!.currentTime / this.timing.duration))
    });
  }
  class FakeAnimation {
    currentTime = 0;
    constructor(public effect: FakeEffect) {
      effect.owner = this;
    }
    cancel() {}
  }
  beforeEach(() => {
    vi.stubGlobal('KeyframeEffect', FakeEffect);
    vi.stubGlobal('Animation', FakeAnimation);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    delete document.documentElement.dataset.motion;
  });

  function run(el: HTMLElement, running: Array<Running>) {
    el.getAnimations = () =>
      running.map(
        ({ name, from, to, ms, at }) =>
          ({
            transitionProperty: name,
            playState: 'running',
            currentTime: at,
            effect: new FakeEffect(el, [{ [name]: `${from}` }, { [name]: `${to}` }], { duration: ms })
          }) as unknown as Animation
      );
    for (const { name, from, to, ms, at } of running) {
      el.style.setProperty(name, String(from + ((to - from) * at) / ms));
    }
  }
  /** Halfway through 400px in 400ms: 1000px/s. */
  const across: Running = { name: '--tx', from: -400, to: 0, ms: 400, at: 200 };
  const carried = (el: HTMLElement) =>
    Array.from({ length: el.style.length }, (_, i) => el.style.item(i))
      .filter((name) => name.startsWith('--carry-'))
      .sort();
  /** How fast the flight on an axis sets off, per second, from what the stylesheet reads. */
  function launch(el: HTMLElement, axis: string, from: number) {
    const stops = el.style
      .getPropertyValue(`--carry-${axis}-e`)
      .slice('linear('.length, -1)
      .split(',')
      .map(Number);
    const ms = parseFloat(el.style.getPropertyValue(`--carry-${axis}-d`));
    return (-from * stops[1]!) / (ms / 1000 / (stops.length - 1));
  }

  it('sets an interrupted flight off the way it was going, though its target is behind it', () => {
    const card = box({ left: 0, top: 0 });
    run(card.el, [across]);
    flip([card.el], () => (card.rect.left = -300));
    // 300px right of its new place, and still moving right.
    expect(carried(card.el)).toEqual(['--carry-tx-d', '--carry-tx-e']);
    expect(launch(card.el, 'tx', 300)).toBeGreaterThan(400);
    expect(card.el.style.getPropertyValue('--tx')).toBe('0');
  });

  it('leaves a flight from rest on the designed curve', () => {
    const card = box({ left: 0, top: 0 });
    run(card.el, []);
    flip([card.el], () => (card.rect.left = 40));
    expect(carried(card.el)).toEqual([]);
  });

  it('goes back to the designed curve on the next ordinary flight', () => {
    const card = box({ left: 0, top: 0 });
    run(card.el, [across]);
    flip([card.el], () => (card.rect.left = -300));
    run(card.el, []);
    card.el.style.setProperty('--tx', '0');
    flip([card.el], () => (card.rect.left = 40));
    expect(carried(card.el)).toEqual([]);
  });

  it('opts out with carry: false, and a shell layout change always does', () => {
    const card = box({ left: 0, top: 0 });
    run(card.el, [across]);
    flip([card.el], () => (card.rect.left = -300), { carry: false });
    expect(carried(card.el)).toEqual([]);
    run(card.el, [across]);
    flipLayout(() => (card.rect.left = -600), { extra: [card.el] });
    expect(carried(card.el)).toEqual([]);
  });

  it('puts every interrupted box of a flip on the spring, so parts of a card stay together', () => {
    const art = box({ left: 0, top: 0 });
    const title = box({ left: 0, top: 60 });
    const rested = box({ left: 0, top: 120 });
    run(art.el, [across]);
    run(title.el, [{ ...across, from: -10 }]); // 25px/s
    run(rested.el, []);
    flip([art.el, title.el, rested.el], () => {
      art.rect.left = title.rect.left = rested.rect.left = -300;
    });
    expect(carried(art.el)).toEqual(carried(title.el));
    expect(carried(title.el)).not.toEqual([]);
    expect(carried(rested.el)).toEqual([]);
  });

  it('keeps a size changing at the same pixels per second on a target of another size', () => {
    const card = document.createElement('div');
    document.body.append(card);
    // Laid out 100px wide and shrinking to it from 300: 150 now, -1000px/s.
    let width = 100;
    card.getBoundingClientRect = () => {
      const sx = Number(card.style.getPropertyValue('--sx') || 1);
      return { left: 0, top: 0, width: width * sx, height: 50 } as DOMRect;
    };
    run(card, [{ name: '--sx', from: 3, to: 1, ms: 200, at: 150 }]);
    flip([card], () => (width = 400));
    // From 150 of 400, heading for 1: still shrinking for now.
    expect(launch(card, 'sx', 150 / 400 - 1) * 400).toBeLessThan(0);
  });

  it("flies at the hand's speed after a fling", () => {
    const card = box({ left: 0, top: 0 });
    hold(card.el);
    card.el.style.setProperty('--tx', '-200');
    fling(card.el, { x: -1500, y: 0 });
    flipFrom(card.el, { left: 0, top: 0, width: 100, height: 50 });
    expect(carried(card.el)).toContain('--carry-tx-e');
    expect(launch(card.el, 'tx', -200)).toBeLessThan(-400);
  });

  it('forgets a throw that flipped nothing, and one too slow to see', async () => {
    const card = box({ left: 0, top: 0 });
    fling(card.el, { x: 2000, y: 0 });
    await Promise.resolve();
    flip([card.el], () => (card.rect.left = 40));
    expect(carried(card.el)).toEqual([]);
    fling(card.el, { x: 20, y: 0 });
    flip([card.el], () => (card.rect.left = 80));
    expect(carried(card.el)).toEqual([]);
  });

  it('carries into a place layout does not have, and not from rest', () => {
    const panel = box({ left: 0, top: 0 });
    run(panel.el, [across]);
    flyTo(panel.el, { tx: -400, ty: 0, sx: 1, sy: 1 });
    expect(carried(panel.el)).toContain('--carry-tx-e');
    expect(panel.el.style.getPropertyValue('--tx')).toBe('-400');
    run(panel.el, []);
    flyTo(panel.el, { tx: 0, ty: 0, sx: 1, sy: 1 });
    expect(carried(panel.el)).toEqual([]);
  });

  it('throws nothing under reduced motion', () => {
    document.documentElement.dataset.motion = 'reduce';
    const card = box({ left: 0, top: 0 });
    run(card.el, [across]);
    fling(card.el, { x: 2000, y: 0 });
    expect(flip([card.el], () => (card.rect.left = 40))).toEqual([]);
    expect(carried(card.el)).toEqual([]);
    expect(card.el.style.getPropertyValue('--tx')).toBe('0');
  });
});
