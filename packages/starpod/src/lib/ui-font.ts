/**
 * Familjen Grotesk's letters sit low in its line box: the box's middle is
 * 0.4em above the baseline, and the letters' is about 0.3em. Anything
 * centered beside a label, such as an icon, then looks too high. These
 * metrics take 0.08em from the ascent (102.5%) and give it to the descent
 * (22.5%), which puts the box's middle between the middles of the capitals
 * and the lowercase. Their sum is the font's own, so no line changes height.
 * Safari before 27.3 ignores them, and shows icons about a pixel high.
 */
const ASCENT = 94.5;
const DESCENT = 30.5;

const FACE = /@font-face\s*\{[^}]*\}/g;
const OVERRIDES = /\s*(?:ascent|descent)-override:[^;}]*;?/g;
const SIZE_ADJUST = /size-adjust:\s*([\d.]+)%/;

/**
 * Writes the centered metrics into every `@font-face` in `html`. A fallback
 * face's `size-adjust` scales its overrides too, so they are divided by it,
 * and text keeps its place when the web font arrives.
 */
export function centerUiFont(html: string): string {
  return html.replace(FACE, (face) => {
    const scale = Number(SIZE_ADJUST.exec(face)?.[1] ?? 100) / 100;
    const percent = (value: number) => `${Number((value / scale).toFixed(4))}%`;
    const rest = face.replace(OVERRIDES, '').replace(/;?\s*\}$/, '');
    return `${rest};ascent-override:${percent(ASCENT)};descent-override:${percent(DESCENT)};}`;
  });
}
