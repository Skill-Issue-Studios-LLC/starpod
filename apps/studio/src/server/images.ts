// What an uploaded picture may be. A person's photo is a JPEG, PNG or WebP.
// A sponsor's logo sits in a circle on the site, so it must be square: an
// SVG, or a PNG for a sponsor with no SVG. Starpod refuses any other logo.

import { upToLastTag } from './tags';

export type ImageKind = 'photo' | 'logo';

export type Checked =
  | { ok: true; extension: string; contentType: string }
  | { ok: false; problem: string; status: number };

// Vercel refuses a request over 4.5 MB before it gets here, form and all.
const MAX_BYTES = 4 * 1024 * 1024;
const PHOTO_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const refuse = (problem: string, status = 422): Checked => ({ ok: false, problem, status });

/** A PNG's width and height, from its IHDR chunk, or null if the bytes aren't a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || PNG_SIGNATURE.some((byte, i) => bytes[i] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** An SVG's size from its root element's viewBox, else its width and height. */
export function svgSize(svg: string): { width: number; height: number } | null {
  const root = /<svg\b[^>]*>/i.exec(upToLastTag(svg))?.[0];
  if (!root) return null;
  const attribute = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(root)?.[1];
  const box = attribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (box?.length === 4 && box[2]! > 0 && box[3]! > 0) return { width: box[2]!, height: box[3]! };
  const width = parseFloat(attribute('width') ?? '');
  const height = parseFloat(attribute('height') ?? '');
  return width > 0 && height > 0 ? { width, height } : null;
}

// Logos show through <img>, where an SVG's scripts never run, but the stored
// file can be opened on its own, so anything that could run is refused.
const ACTIVE_SVG = /<script\b|<foreignObject\b|\son[a-z]+\s*=|javascript:/i;

/** Square to within 1%, as Starpod checks, which allows for rounding in an exported viewBox. */
const isSquare = ({ width, height }: { width: number; height: number }) =>
  Math.abs(width / height - 1) <= 0.01;

const notSquare = ({ width, height }: { width: number; height: number }) =>
  refuse(`Use a square logo. This one is ${Math.round(width)} × ${Math.round(height)}.`);

/** Why a file of this size can't be uploaded, if it can't. The page asks too, since the server may never see it. */
export const tooLarge = (kind: ImageKind, size: number): string | null =>
  size > MAX_BYTES ? `Use a ${kind} of 4 MB or less.` : null;

export function checkImage(kind: ImageKind, type: string, bytes: Uint8Array): Checked {
  const problem = tooLarge(kind, bytes.length);
  if (problem) return refuse(problem, 413);
  if (kind === 'photo') {
    const extension = PHOTO_TYPES[type];
    return extension
      ? { ok: true, extension, contentType: type }
      : refuse('Use a JPEG, PNG or WebP photo.', 415);
  }
  if (type === 'image/png') {
    const size = pngSize(bytes);
    if (!size) return refuse('This file isn’t a PNG. Use an SVG logo, or a PNG if the sponsor has no SVG.', 415);
    return isSquare(size) ? { ok: true, extension: 'png', contentType: type } : notSquare(size);
  }
  if (type === 'image/svg+xml') {
    const svg = new TextDecoder().decode(bytes);
    if (ACTIVE_SVG.test(svg)) return refuse('This SVG has scripts in it. Export it again as a plain SVG.');
    const size = svgSize(svg);
    if (!size) return refuse('This SVG has no size. Give it a square viewBox.');
    return isSquare(size) ? { ok: true, extension: 'svg', contentType: type } : notSquare(size);
  }
  return refuse('Use an SVG logo, or a PNG if the sponsor has no SVG.', 415);
}
