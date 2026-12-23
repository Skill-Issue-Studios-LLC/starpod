import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Cast } from '../../packages/starpod/src/cast';
import { isRunning, resolveShowSponsor } from '../../packages/starpod/src/lib/show-sponsor';

const cast = vi.hoisted(() => ({ sponsors: [] as Cast['sponsors'] }));
vi.mock('../../packages/starpod/src/lib/cast-source', () => ({
  getCast: async () => ({ people: [], appearances: [], sponsorships: [], ...cast })
}));

const acme = { id: 'acme', name: 'Acme', url: 'https://acme.example', img: null };

beforeEach(() => {
  cast.sponsors = [acme];
});

describe('isRunning', () => {
  it('runs through the whole of its last day, and not after', () => {
    expect(isRunning('2027-06-30', new Date('2027-06-30T23:59:59Z'))).toBe(true);
    expect(isRunning('2027-06-30', new Date('2027-07-01T00:00:00Z'))).toBe(false);
  });

  it('runs on with no last day', () => {
    expect(isRunning(undefined)).toBe(true);
  });
});

describe('resolveShowSponsor', () => {
  it("takes the cast's name and link, and shows in both places by default", async () => {
    expect(await resolveShowSponsor({ id: 'acme', role: 'Glassware sponsor' })).toMatchObject({
      name: 'Acme',
      url: 'https://acme.example',
      role: 'Glassware sponsor',
      action: 'Visit Acme',
      inSidebar: true,
      inBand: true
    });
  });

  it('shows only where it is placed, through its own link', async () => {
    expect(
      await resolveShowSponsor({
        id: 'acme',
        role: 'Glassware sponsor',
        placements: ['band'],
        url: 'https://acme.example/?ref=show'
      })
    ).toMatchObject({
      url: 'https://acme.example/?ref=show',
      inSidebar: false,
      inBand: true
    });
  });

  it('is gone once its sponsorship has ended', async () => {
    expect(
      await resolveShowSponsor({ id: 'acme', role: 'Glassware sponsor', until: '2020-01-01' })
    ).toBeUndefined();
  });

  it("fails on an id the cast doesn't have, listing those it does", async () => {
    await expect(resolveShowSponsor({ id: 'acne', role: 'Sponsor' })).rejects.toThrow(
      /sponsor\.id is acne, which the cast doesn't have\. Its sponsors: acme\./
    );
  });

  it('still builds when the cast came back empty', async () => {
    cast.sponsors = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await resolveShowSponsor({ id: 'acme', role: 'Sponsor' })).toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('fails on an image file that is not there', async () => {
    await expect(
      resolveShowSponsor({ id: 'acme', role: 'Sponsor', photo: 'missing.webp' })
    ).rejects.toThrow(/missing\.webp, is not in src\/img\/sponsors\//);
  });
});
