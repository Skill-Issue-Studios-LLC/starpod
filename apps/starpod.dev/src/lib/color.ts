// OKLCH maths for the Look section: the hues an artwork is made of, and how
// readable a colour is on another. Pure, so the browser samples the artwork
// and the tests feed it pixels.

export type Oklch = { l: number; c: number; h: number };

const toLinear = (channel: number) => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** An sRGB colour (0–255 channels) in OKLCH; `l` is 0–1, `h` in degrees. */
export function rgbToOklch(red: number, green: number, blue: number): Oklch {
  const r = toLinear(red);
  const g = toLinear(green);
  const b = toLinear(blue);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const hue = (Math.atan2(bb, a) * 180) / Math.PI;
  return { l: lightness, c: Math.hypot(a, bb), h: (hue + 360) % 360 };
}

/** Linear sRGB channels, clipped into the gamut. */
function toLinearRgb({ l, c, h }: Oklch): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l1 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m1 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s1 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (x: number) => Math.min(1, Math.max(0, x));
  return [
    clip(4.0767416621 * l1 - 3.3077115913 * m1 + 0.2309699292 * s1),
    clip(-1.2684380046 * l1 + 2.6097574011 * m1 - 0.3413193965 * s1),
    clip(-0.0041960863 * l1 - 0.7034186147 * m1 + 1.707614701 * s1)
  ];
}

const luminance = (colour: Oklch) => {
  const [r, g, b] = toLinearRgb(colour);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio between two colours, 1 to 21. */
export function contrast(a: Oklch, b: Oklch): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const BINS = 36;
const MIN_APART = 35;

const hueDistance = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/**
 * The hues an image is made of, strongest first: pixels grouped into 10°
 * bins weighted by how colourful they are, greys and near-black or
 * near-white ignored, and hues closer than 35° merged. `pixels` is RGBA, as
 * a canvas's getImageData gives it. An all-grey image has none.
 */
export function artworkHues(pixels: ArrayLike<number>, max = 4): number[] {
  const weight = new Float64Array(BINS);
  const x = new Float64Array(BINS);
  const y = new Float64Array(BINS);
  let total = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const { l, c, h } = rgbToOklch(pixels[i], pixels[i + 1], pixels[i + 2]);
    if (c < 0.04 || l < 0.18 || l > 0.96) continue;
    const bin = Math.floor(h / (360 / BINS)) % BINS;
    weight[bin] += c;
    x[bin] += c * Math.cos((h * Math.PI) / 180);
    y[bin] += c * Math.sin((h * Math.PI) / 180);
    total += c;
  }
  if (total === 0) return [];
  const hues: number[] = [];
  const order = [...weight.keys()].sort((a, b) => weight[b] - weight[a]);
  for (const bin of order) {
    if (hues.length === max || weight[bin] < total * 0.04) break;
    const hue = Math.round(((Math.atan2(y[bin], x[bin]) * 180) / Math.PI + 360) % 360);
    if (hues.every((chosen) => hueDistance(chosen, hue) >= MIN_APART)) {
      hues.push(hue);
    }
  }
  return hues;
}

/** Reads `oklch(62% 0.15 292)`, as the theme's tokens are written. */
export function parseOklch(css: string): Oklch {
  const match = /oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)/.exec(css);
  if (!match) throw new Error(`Not an oklch() colour: ${css}`);
  return { l: Number(match[1]) / 100, c: Number(match[2]), h: Number(match[3]) };
}
