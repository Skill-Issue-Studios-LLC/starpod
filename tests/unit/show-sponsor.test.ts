import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Cast } from '../../packages/starpod/src/cast';
import { isRunning, resolveShowSponsor } from '../../packages/starpod/src/lib/show-sponsor';

const cast = vi.hoisted(() => ({ sponsors: [] as Cast['sponsors'] }));
vi.mock('../../packages/starpod/src/lib/cast-source', () => ({
  getCast: async () => ({ people: [], appearances: [], sponsorships: [], ...cast })
}));

const remote = vi.hoisted(() => ({
  size: undefined as { width: number; height: number; format: string } | undefined
}));
vi.mock('../../packages/starpod/src/lib/remote-image', async (original) => ({
  ...(await original<object>()),
  remoteSize: async () => remote.size,
  getLoadableImage: async ({ src, widths }: { src: string; widths: Array<number> }) => ({
    src,
    srcSet: { attribute: widths.join(',') }
  })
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

  describe('with a photo by URL', () => {
    const photo = 'https://cdn.example/acme.jpg';
    const chosen = { id: 'acme', role: 'Sponsor', photo };

    it('offers it at up to 1280 wide, keeping its shape', async () => {
      remote.size = { width: 2000, height: 800, format: 'jpg' };
      expect((await resolveShowSponsor(chosen))?.photo).toEqual({
        src: photo,
        srcset: '640,960,1280',
        width: 1280,
        height: 512
      });
    });

    it('never enlarges a small one', async () => {
      remote.size = { width: 700, height: 350, format: 'jpg' };
      expect((await resolveShowSponsor(chosen))?.photo).toMatchObject({
        srcset: '640,700',
        width: 700
      });
    });

    it('goes without one that does not load', async () => {
      remote.size = undefined;
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect((await resolveShowSponsor(chosen))?.photo).toBeUndefined();
      expect(warn).toHaveBeenCalledOnce();
      warn.mockRestore();
    });

    it('refuses an SVG by name', async () => {
      remote.size = { width: 10, height: 10, format: 'svg' };
      await expect(resolveShowSponsor(chosen)).rejects.toThrow(/acme\.jpg, is an SVG/);
    });
  });

  it('fails on an image file that is not there', async () => {
    await expect(
      resolveShowSponsor({ id: 'acme', role: 'Sponsor', photo: 'missing.webp' })
    ).rejects.toThrow(/missing\.webp, is not in src\/img\/sponsors\//);
  });
});
