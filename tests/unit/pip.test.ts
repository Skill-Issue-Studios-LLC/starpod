import { describe, expect, it } from 'vitest';
import { landing } from 'starpod/src/components/media/pip';

const room = { left: 200, top: 0, width: 1000, height: 600, bottom: 600 };
const still = { x: 0, y: 0 };

describe('where a thrown picture lands', () => {
  it('is the nearest corner when the hand stopped first', () => {
    expect(landing(room, { x: 300, y: 100 }, still)).toBe('nw');
    expect(landing(room, { x: 1100, y: 500 }, still)).toBe('se');
  });

  it('is the corner the throw was heading for, short of the middle', () => {
    expect(landing(room, { x: 1000, y: 500 }, { x: -2000, y: 0 })).toBe('sw');
    expect(landing(room, { x: 1000, y: 500 }, { x: -2000, y: -1500 })).toBe(
      'nw'
    );
    expect(landing(room, { x: 1000, y: 500 }, { x: -500, y: 0 })).toBe('se');
  });

  it('is never the player bar for a throw, however hard', () => {
    expect(landing(room, { x: 300, y: 590 }, { x: 0, y: 9000 })).toBe('sw');
  });

  it('is the player bar for a hand that lets go over it, however it was moving', () => {
    expect(landing(room, { x: 300, y: 620 }, still)).toBe('dock');
    expect(landing(room, { x: 300, y: 620 }, { x: 0, y: -5000 })).toBe('dock');
  });
});
