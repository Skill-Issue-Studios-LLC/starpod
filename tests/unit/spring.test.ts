import { describe, expect, it } from 'vitest';
import { glide, resize, type Spring } from 'starpod/src/motion/spring';

/** The offset still to travel, at each of a spring's evenly spaced stops. */
function offsets({ from, easing }: Spring) {
  const stops = easing.slice('linear('.length, -1).split(',').map(Number);
  return stops.map((progress) => from * (1 - progress));
}
/** Pixels per second over a spring's first stop. */
function launch(spring: Spring) {
  const [a, b, ...rest] = offsets(spring);
  return (b! - a!) / (spring.ms / 1000 / (rest.length + 1));
}

describe.each([
  ['glide', glide],
  ['resize', (offset: number, speed: number) => resize(offset, speed, 1000)]
])('%s', (_, spring) => {
  it.each([
    [300, 2000],
    [300, -900],
    [-300, 900],
    [-700, -3000]
  ])('sets off from %d px at %d px/s and lands', (offset, speed) => {
    const baked = spring(offset, speed);
    expect(baked.from).toBe(offset);
    expect(offsets(baked)[0]).toBe(offset);
    expect(offsets(baked).at(-1)).toBeCloseTo(0);
    expect(baked.ms).toBeGreaterThan(200);
    expect(baked.ms).toBeLessThan(1200);
    // The first stop is a frame in: the spring may have pulled that long.
    const pull =
      ((2 * Math.PI) / 0.42) ** 2 * Math.abs(offset) + 30 * Math.abs(speed);
    expect(Math.abs(launch(baked) - speed)).toBeLessThan(pull / 60);
  });

  it('is closer to its starting speed than a standstill is', () => {
    expect(launch(spring(300, 3000))).toBeGreaterThan(1500);
    expect(launch(spring(300, 0))).toBeLessThan(0);
  });

  it('glides on before it comes back when it was heading away', () => {
    expect(Math.max(...offsets(spring(300, 3000)))).toBeGreaterThan(330);
  });
});

describe('glide', () => {
  it('keeps what sits on the far edge of a resizing box there, when firm', () => {
    // A box 400px off and 200px too narrow, and a button on its right edge.
    const left = offsets(glide(400, 900, true));
    const width = offsets(resize(-200, 300, 100));
    const button = offsets(glide(200, 1200, true));
    for (let i = 1; i < 20; i++) {
      expect(left[i]! + width[i]!).toBeCloseTo(button[i]!, 1);
    }
  });

  it.each([
    [40, -6000],
    [-40, 6000],
    [400, -9000],
    [1400, -9000]
  ])(
    'from %d px at %d px/s passes its target by 16px at most',
    (offset, speed) => {
      const past = Math.max(
        ...offsets(glide(offset, speed)).map(
          (left) => -Math.sign(offset) * left
        )
      );
      expect(past).toBeGreaterThan(5);
      expect(past).toBeLessThanOrEqual(16.01);
    }
  );

  it.each([
    [300, -5000, 0],
    [-176, 5000, 4.8],
    [0, 2000, 4.8],
    [1400, 0, 0]
  ])(
    'from %d px at %d px/s passes its target by no more than the %d px it has',
    (offset, speed, room) => {
      const baked = glide(offset, speed, false, room);
      for (const left of offsets(baked)) {
        expect(-Math.sign(baked.from) * left).toBeLessThanOrEqual(room + 0.01);
      }
    }
  );

  it('still sets off faster than from a standstill with no room past its target', () => {
    expect(launch(glide(-176, 2000, false, 0))).toBeGreaterThan(
      2 * launch(glide(-176, 0, false, 0))
    );
  });

  it.each([2000, -2000])(
    'carries a throw at %d px/s let go right over its target a little past it',
    (speed) => {
      const path = offsets(glide(0, speed));
      expect(Math.abs(path[0]!)).toBeLessThanOrEqual(0.5);
      const furthest = path.reduce((a, b) =>
        Math.abs(b) > Math.abs(a) ? b : a
      );
      expect(Math.sign(furthest)).toBe(Math.sign(speed));
      expect(Math.abs(furthest)).toBeGreaterThan(8);
      expect(Math.abs(furthest)).toBeLessThanOrEqual(16.01);
      expect(path.at(-1)).toBeCloseTo(0);
    }
  );
});

describe('resize', () => {
  it.each([
    [200, -8000],
    [-200, 8000],
    [1, -500]
  ])('from %d px at %d px/s never passes its target', (offset, speed) => {
    for (const left of offsets(resize(offset, speed, 1000))) {
      expect(left * Math.sign(offset)).toBeGreaterThan(-0.5);
    }
  });

  it('never shrinks a box away', () => {
    // 60px wide, growing to 400, and still shrinking fast.
    expect(
      Math.min(
        ...offsets(resize(60 - 400, -9000, 60)).map((left) => 400 + left)
      )
    ).toBeGreaterThan(30);
  });
});
