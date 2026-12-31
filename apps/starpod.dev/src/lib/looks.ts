// The colors Studio offers, in one place. The settings page (LookSection) and
// the public preview both read these, so what a podcaster is shown before
// signing in is what they can actually pick afterwards.
//
// A Starpod site wears one look today: Starpod's own tokens, re-tinted to the
// accent hue (../server/site/theme.ts turns a Theme into that CSS). Both the
// preview and the site build read the tokens from there, so a second look is
// a second entry beside that one, not another copy of this file.
import { hue, type Theme } from '../server/model';

/** An accent to pick by name. The slider between them is the same hue, finer. */
export type Accent = { name: string; hue: number };

export const ACCENTS: Accent[] = [
  { name: 'Iris', hue: 292 },
  { name: 'Sky', hue: 235 },
  { name: 'Aqua', hue: 200 },
  { name: 'Mint', hue: 165 },
  { name: 'Lime', hue: 125 },
  { name: 'Amber', hue: 70 },
  { name: 'Coral', hue: 35 },
  { name: 'Rose', hue: 355 }
];

/** Light, dark, or whatever the listener's device says. */
export const MODES: Array<{ value: Theme['mode']; label: string; hint: string }> = [
  { value: 'system', label: 'Match the device', hint: 'Light or dark, as each listener’s device is set' },
  { value: 'light', label: 'Light', hint: 'Always light' },
  { value: 'dark', label: 'Dark', hint: 'Always dark' }
];

/** The accent a new site starts on, the first preset. */
export const DEFAULT_ACCENT = ACCENTS[0].hue;

const MODE_VALUES = MODES.map(({ value }) => value);

/**
 * The theme a link carries, from `accent` and `mode` in a URL. A hue that is
 * missing, empty or not a hue of its own is the default: `Number(null)` and
 * `Number('')` are both 0, which is a real hue and would be a silent red.
 */
export function themeFromParams(params: URLSearchParams): Theme {
  const typed = params.get('accent')?.trim();
  const accent = typed ? Number(typed) : Number.NaN;
  const mode = params.get('mode') as Theme['mode'] | null;
  return {
    accent: hue(Number.isFinite(accent) && accent >= 0 && accent <= 360 ? Math.round(accent) : DEFAULT_ACCENT),
    mode: mode && MODE_VALUES.includes(mode) ? mode : 'system'
  };
}
