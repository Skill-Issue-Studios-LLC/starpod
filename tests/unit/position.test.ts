import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HEARD_PREFIX,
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
    expect(readPosition('ep')).toBe(754);
  });

  it('is never one an older version, in another tab, has since moved', () => {
    leave(754, LEFT_OFF.away);
    localStorage.setItem(`${POSITION_PREFIX}ep`, '900');
    expect(leftOffAt('ep', 3600)).toBe(0);
    expect(readPosition('ep')).toBe(900);
  });

  it('is never one whose place was saved and its time was not', () => {
    leave(754, LEFT_OFF.away);
    const save = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key,
      value
    ) {
      if (key.startsWith(HEARD_PREFIX)) {
        throw new DOMException('Full', 'QuotaExceededError');
      }
      save.call(this, key, value);
    });
    savePosition('ep', 900);
    full.mockRestore();
    expect(readPosition('ep')).toBe(900);
    expect(leftOffAt('ep', 3600)).toBe(0);
  });
});
