import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LEFT_OFF,
  leftOffAt,
  POSITION_PREFIX,
  readPosition,
  savePosition
} from 'starpod/src/components/media/position';

describe('saved positions', () => {
  afterEach(() => localStorage.clear());

  it('reads where an episode was left, and 0 for anything else', () => {
    localStorage.setItem(`${POSITION_PREFIX}ep-1`, '754');
    localStorage.setItem(`${POSITION_PREFIX}ep-2`, 'junk');
    expect(readPosition('ep-1')).toBe(754);
    expect(readPosition('ep-2')).toBe(0);
    expect(readPosition('ep-3')).toBe(0);
  });
});

describe('an episode left off', () => {
  const leave = (seconds: number, ago: number) => {
    vi.useFakeTimers({ now: Date.now() });
    savePosition('ep', seconds);
    vi.advanceTimersByTime(ago);
  };
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('is one not heard for a while, short of its end', () => {
    leave(754, LEFT_OFF.away);
    expect(leftOffAt('ep', 3600)).toBe(754);
    // Some feeds give no length.
    expect(leftOffAt('ep', 0)).toBe(754);
    expect(leftOffAt('ep', 800)).toBe(0);
  });

  it('is not one heard lately, or hardly begun', () => {
    leave(754, LEFT_OFF.away - 1);
    expect(leftOffAt('ep', 3600)).toBe(0);
    leave(60, LEFT_OFF.away);
    expect(leftOffAt('ep', 3600)).toBe(0);
  });

  it('stays left off when a paused page saves the same place again', () => {
    leave(754, LEFT_OFF.away);
    savePosition('ep', 754.4);
    expect(leftOffAt('ep', 3600)).toBe(754);
    savePosition('ep', 760);
    expect(leftOffAt('ep', 3600)).toBe(0);
  });

  it('is never one whose time was not saved', () => {
    localStorage.setItem(`${POSITION_PREFIX}ep`, '754');
    expect(leftOffAt('ep', 3600)).toBe(0);
  });
});
