import { describe, expect, it } from 'vitest';

import { checkImage, pngSize, svgSize, tooLarge } from '../src/server/images';

/** The first 24 bytes of a PNG of this size: enough for its IHDR. */
function png(width: number, height: number) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}
const svg = (text: string) => new TextEncoder().encode(text);
const logo = (type: string, bytes: Uint8Array) => checkImage('logo', type, bytes);

describe('a sponsor logo', () => {
  it('may be a square SVG or a square PNG', () => {
    expect(logo('image/svg+xml', svg('<svg viewBox="0 0 64 64"><path d="M0 0h64"/></svg>'))).toEqual({
      ok: true,
      extension: 'svg',
      contentType: 'image/svg+xml'
    });
    expect(logo('image/png', png(512, 512))).toMatchObject({ ok: true, extension: 'png' });
  });

  it('is refused in no time when its tags never end', { timeout: 60_000 }, () => {
    const start = performance.now();
    expect(logo('image/svg+xml', svg('<svg '.repeat(60_000))).ok).toBe(false);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('allows 1% off square, for rounding in an exported viewBox', () => {
    expect(logo('image/svg+xml', svg('<svg viewBox="0 0 340 342.5">')).ok).toBe(true);
    expect(logo('image/png', png(500, 506)).ok).toBe(false);
  });

  it('is refused when it is not square, with its size', () => {
    expect(logo('image/svg+xml', svg('<svg viewBox="0 0 744 675">'))).toEqual({
      ok: false,
      problem: 'Use a square logo. This one is 744 × 675.',
      status: 422
    });
    expect(logo('image/png', png(1200, 400))).toMatchObject({ problem: 'Use a square logo. This one is 1200 × 400.' });
  });

  it('is refused as a JPEG or WebP, which a photo may be', () => {
    expect(logo('image/jpeg', new Uint8Array(10))).toEqual({
      ok: false,
      problem: 'Use an SVG logo, or a PNG if the sponsor has no SVG.',
      status: 415
    });
    expect(checkImage('photo', 'image/jpeg', new Uint8Array(10)).ok).toBe(true);
    expect(checkImage('photo', 'image/svg+xml', svg('<svg viewBox="0 0 1 1">')).ok).toBe(false);
  });

  it('is refused when a PNG’s bytes are not a PNG', () => {
    expect(logo('image/png', new Uint8Array(40))).toMatchObject({ ok: false, status: 415 });
  });

  it('is refused as an SVG that could run code when opened on its own', () => {
    for (const text of [
      '<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>',
      '<svg viewBox="0 0 1 1" onload="alert(1)"></svg>',
      '<svg viewBox="0 0 1 1"><foreignObject/></svg>',
      '<svg viewBox="0 0 1 1"><a href="javascript:alert(1)"/></svg>'
    ]) {
      expect(logo('image/svg+xml', svg(text)), text).toMatchObject({
        ok: false,
        problem: 'This SVG has scripts in it. Export it again as a plain SVG.'
      });
    }
  });

  it('is refused as an SVG with no size', () => {
    expect(logo('image/svg+xml', svg('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toMatchObject({
      problem: 'This SVG has no size. Give it a square viewBox.'
    });
  });

  it('is refused over 4 MB, before Vercel refuses the request at 4.5', () => {
    expect(logo('image/png', new Uint8Array(4 * 1024 * 1024 + 1))).toMatchObject({ ok: false, status: 413 });
  });
});

describe('measuring', () => {
  it('reads a PNG’s size from its header', () => {
    expect(pngSize(png(1400, 1400))).toEqual({ width: 1400, height: 1400 });
    expect(pngSize(new Uint8Array(24))).toBeNull();
  });

  it('reads an SVG’s viewBox, else its width and height, from the root only', () => {
    expect(svgSize('<?xml version="1.0"?><svg viewBox="-13 0 366,366">')).toEqual({ width: 366, height: 366 });
    expect(svgSize('<svg width="160px" height="40px">')).toEqual({ width: 160, height: 40 });
    expect(svgSize('<svg viewBox="0 0 10 10"><svg viewBox="0 0 40 10"/></svg>')).toEqual({ width: 10, height: 10 });
    expect(svgSize('<html></html>')).toBeNull();
  });
});

it('a file that is too large is told the limit', () => {
  expect(tooLarge('photo', 4 * 1024 * 1024)).toBeNull();
  expect(tooLarge('photo', 4 * 1024 * 1024 + 1)).toBe('Use a photo of 4 MB or less.');
});
