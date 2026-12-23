import { describe, expect, it } from 'vitest';
import { coast, trail } from 'starpod/src/motion/trail';

const at = (timeStamp: number, clientX: number, clientY = 0) => ({
  timeStamp,
  clientX,
  clientY
});

describe('trail', () => {
  it('tells a hand its speed on both axes, in pixels per second', () => {
    const hand = trail(at(0, 0, 100));
    hand.add(at(20, 10, 80));
    hand.add(at(50, 50, 50));
    expect(hand.velocity(55)).toEqual({ x: 1000, y: -1000 });
  });

  it('counts only the last 100ms', () => {
    const hand = trail(at(0, 0));
    // A long way fast, then slowly.
    hand.add(at(50, 500));
    hand.add(at(200, 500));
    hand.add(at(250, 505));
    hand.add(at(300, 510));
    expect(hand.velocity(300).x).toBe(100);
  });

  it('throws nothing when the hand rested before lifting', () => {
    const hand = trail(at(0, 0));
    hand.add(at(50, 200));
    expect(hand.velocity(129).x).toBe(4000);
    expect(hand.velocity(130)).toEqual({ x: 0, y: 0 });
  });

  it('throws nothing on a press alone', () => {
    expect(trail(at(10, 5)).velocity(12)).toEqual({ x: 0, y: 0 });
  });

  it('coasts 220ms', () => {
    expect(coast(100, 1000)).toBe(320);
    expect(coast(100, -1000)).toBe(-120);
  });
});
