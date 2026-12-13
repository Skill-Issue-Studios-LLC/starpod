import type { Theme } from '../model';

// Starpod's tokens (packages/starpod/src/styles/tokens.css), re-tinted to
// one accent hue. Lightness and chroma follow the hand-tuned Mint (light)
// and Amber (dark) looks; the neutrals carry a trace of the hue.

const oklch = (l: number, c: number, h: number) =>
  `oklch(${l}% ${c} ${Math.round((((h % 360) + 360) % 360) * 10) / 10})`;

const light = (h: number) => ({
  '--accent': oklch(62, 0.15, h),
  '--accent-ink': oklch(45, 0.12, h + 5),
  '--accent-soft': oklch(95, 0.035, h),
  '--glow-a': oklch(88, 0.09, h),
  '--glow-b': oklch(62, 0.15, h),
  '--ground': oklch(97.5, 0.008, h),
  '--surface': oklch(99.6, 0.002, h),
  '--raised': oklch(95.2, 0.01, h),
  '--line': oklch(90.5, 0.014, h),
  '--line-strong': oklch(83, 0.02, h),
  '--ink': oklch(24, 0.04, h + 10),
  '--text': oklch(37, 0.034, h),
  '--muted': oklch(49, 0.026, h),
  '--on-ink': oklch(98.5, 0.006, h),
  'color-scheme': 'light'
});

const dark = (h: number) => ({
  '--accent': oklch(78, 0.15, h),
  '--accent-ink': oklch(86, 0.11, h + 5),
  '--accent-soft': oklch(28, 0.06, h - 10),
  '--glow-a': oklch(80, 0.15, h + 5),
  '--glow-b': oklch(66, 0.19, h - 25),
  '--ground': oklch(15, 0.02, h),
  '--surface': oklch(18.5, 0.022, h),
  '--raised': oklch(23, 0.025, h),
  '--line': oklch(27, 0.03, h),
  '--line-strong': oklch(33, 0.035, h),
  '--ink': oklch(97.65, 0.005, h),
  '--text': oklch(83, 0.016, h),
  '--muted': oklch(71, 0.02, h),
  '--on-ink': oklch(16, 0.03, h),
  'color-scheme': 'dark'
});

/** Each scheme's tokens for a hue, for the dashboard's contrast check. */
export const schemes = { light, dark };

const rule = (tokens: Record<string, string>) =>
  `:root {\n${Object.entries(tokens)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join('\n')}\n}\n`;

/**
 * The site's theme.css. Loaded after Starpod's own styles, so a forced mode
 * overrides both of Starpod's schemes and `system` follows the visitor.
 */
export function themeCss({ accent, mode }: Theme): string {
  switch (mode) {
    case 'light':
      return rule(light(accent));
    case 'dark':
      return rule(dark(accent));
    case 'system':
      return `${rule(light(accent))}\n@media (prefers-color-scheme: dark) {\n${rule(dark(accent))}}\n`;
  }
}
