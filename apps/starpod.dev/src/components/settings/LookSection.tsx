// Accent and light/dark. No color codes: pick a hue from your artwork, a
// preset, or the slider, and see it on both schemes with its contrast.
import { useEffect, useState } from 'preact/hooks';

import { artworkHues, contrast, parseOklch } from '../../lib/color';
import { hue, type ShowSettings, type Theme } from '../../server/model';
import { schemes } from '../../server/site/theme';
import type { Update } from './ShowSection';
import { Section } from './ui';

const PRESETS = [
  { name: 'Iris', hue: 292 },
  { name: 'Sky', hue: 235 },
  { name: 'Aqua', hue: 200 },
  { name: 'Mint', hue: 165 },
  { name: 'Lime', hue: 125 },
  { name: 'Amber', hue: 70 },
  { name: 'Coral', hue: 35 },
  { name: 'Rose', hue: 355 }
];

const MODES: Array<{ value: Theme['mode']; label: string; hint: string }> = [
  { value: 'system', label: 'Match the device', hint: 'Light or dark, as each listener’s device is set' },
  { value: 'light', label: 'Light', hint: 'Always light' },
  { value: 'dark', label: 'Dark', hint: 'Always dark' }
];

const swatch = (h: number) => schemes.dark(h)['--accent'];

/** Samples the artwork's hues in the browser; through our origin when its host forbids reading it. */
function useArtworkHues(showId: string, artwork: string | undefined) {
  const [hues, setHues] = useState<number[] | 'unreadable' | null>(artwork ? null : []);
  useEffect(() => {
    if (!artwork) return;
    let canceled = false;
    const sample = (src: string) =>
      new Promise<number[]>((resolve, reject) => {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 64;
            const context = canvas.getContext('2d', { willReadFrequently: true })!;
            context.drawImage(image, 0, 0, 64, 64);
            resolve(artworkHues(context.getImageData(0, 0, 64, 64).data));
          } catch (error) {
            reject(error);
          }
        };
        image.onerror = reject;
        image.src = src;
      });
    sample(artwork)
      .catch(() => sample(`/api/shows/${showId}/artwork`))
      .then((found) => !canceled && setHues(found))
      .catch(() => !canceled && setHues('unreadable'));
    return () => {
      canceled = true;
    };
  }, [artwork]);
  return hues;
}

/**
 * One accent to pick: the radio itself, wearing the color. Being a radio, the
 * set is one tab stop the arrow keys walk, and anything driving the page by
 * role presses the swatch it can see.
 */
function Swatch(props: { h: number; name: string; selected: boolean; onPick: () => void }) {
  return (
    <input
      type="radio"
      name="accent"
      aria-label={props.name}
      title={props.name}
      checked={props.selected}
      onChange={props.onPick}
      class="size-10 cursor-pointer appearance-none rounded-full ring-1 ring-hair-strong transition-transform hover:scale-105 checked:ring-2 checked:ring-ink checked:ring-offset-4 checked:ring-offset-deep motion-reduce:transition-none"
      style={{ background: swatch(props.h) }}
    />
  );
}

/** A miniature of the site in one scheme, with the contrast of its link text. */
function SchemeChip({ scheme, h }: { scheme: 'light' | 'dark'; h: number }) {
  const tokens = schemes[scheme](h);
  const ratio = contrast(parseOklch(tokens['--accent-ink']), parseOklch(tokens['--surface']));
  const passes = ratio >= 4.5;
  return (
    <figure
      class="flex-1 rounded-xl p-4 ring-1 ring-hair-strong"
      style={{ background: tokens['--surface'], color: tokens['--text'] }}
    >
      <figcaption class="text-[12px] font-medium tracking-wide uppercase" style={{ color: tokens['--muted'] }}>
        {scheme === 'light' ? 'Light' : 'Dark'}
      </figcaption>
      <p class="mt-2 text-[15px] leading-snug" style={{ color: tokens['--ink'] }}>
        Episode 42 is out.{' '}
        <span class="font-semibold underline underline-offset-2" style={{ color: tokens['--accent-ink'] }}>
          Listen now
        </span>
      </p>
      <div class="mt-3 flex items-center gap-2">
        <span class="h-1.5 flex-1 rounded-full" style={{ background: tokens['--line'] }}>
          <span class="block h-full w-2/5 rounded-full" style={{ background: tokens['--accent'] }} />
        </span>
        <span class="font-mono text-[12px]" style={{ color: tokens['--muted'] }}>
          {ratio.toFixed(1)}:1 {passes ? 'readable' : 'low contrast'}
        </span>
      </div>
    </figure>
  );
}

export default function LookSection(props: {
  showId: string;
  artwork: string | undefined;
  draft: ShowSettings;
  update: Update;
}) {
  const { draft, update } = props;
  const { accent, mode } = draft.theme;
  const found = useArtworkHues(props.showId, props.artwork);
  const setAccent = (h: number) => update((d) => ({ ...d, theme: { ...d.theme, accent: hue(h) } }));
  const setMode = (value: Theme['mode']) => update((d) => ({ ...d, theme: { ...d.theme, mode: value } }));
  const track = Array.from({ length: 13 }, (_, i) => swatch(i * 30)).join(', ');

  return (
    <Section id="look" title="Look" lede="One accent color runs through your site: links, the player, the bits you can press.">
      <fieldset class="space-y-5">
        <legend class="text-[15px] font-medium text-soft">Accent color</legend>
        {props.artwork && (
          <div class="flex flex-wrap items-center gap-4">
            <img src={props.artwork} alt="" class="size-10 rounded-lg bg-panel object-contain ring-1 ring-hair" />
            <span class="text-[14px] text-muted">From your artwork</span>
            <div class="flex flex-wrap gap-3">
              {found === null
                ? [0, 1, 2].map((i) => <span key={i} class="size-10 animate-pulse rounded-full bg-raised motion-reduce:animate-none" />)
                : (found === 'unreadable' ? [] : found).map((h, i) => (
                    <Swatch key={h} h={h} name={`Artwork color ${i + 1}`} selected={accent === h} onPick={() => setAccent(h)} />
                  ))}
            </div>
            {found?.length === 0 && <span class="text-[14px] text-muted">Your artwork is mostly gray, so pick a preset.</span>}
            {found === 'unreadable' && (
              <span class="text-[14px] text-muted">We could not read the colors in your artwork, so pick a preset.</span>
            )}
          </div>
        )}
        <div class="flex flex-wrap gap-3">
          {PRESETS.map((preset) => (
            <Swatch
              key={preset.name}
              h={preset.hue}
              name={preset.name}
              selected={accent === preset.hue}
              onPick={() => setAccent(preset.hue)}
            />
          ))}
        </div>
        <div class="space-y-2">
          <label for="hue" class="flex justify-between text-[14px] text-muted">
            <span>Or fine-tune</span>
            <span class="font-mono tabular-nums">{Math.round(accent)}°</span>
          </label>
          <input
            id="hue"
            type="range"
            min={0}
            max={360}
            step={1}
            value={accent}
            onInput={(event) => setAccent(Number(event.currentTarget.value))}
            class="hue-slider w-full"
            style={{ '--track': `linear-gradient(to right, ${track})`, '--thumb': swatch(accent) }}
          />
        </div>
      </fieldset>

      <fieldset class="space-y-3">
        <legend class="text-[15px] font-medium text-soft">Light or dark</legend>
        <div class="grid gap-2 sm:grid-cols-3">
          {MODES.map((option) => (
            <label
              key={option.value}
              class="cursor-pointer rounded-xl bg-panel p-3.5 ring-1 ring-hair-strong transition has-checked:ring-2 has-checked:ring-aqua has-focus-visible:outline-2 has-focus-visible:outline-aqua"
            >
              <input
                type="radio"
                name="mode"
                value={option.value}
                checked={mode === option.value}
                onChange={() => setMode(option.value)}
                class="sr-only"
              />
              <span class="block text-[15px] text-ink">{option.label}</span>
              <span class="mt-0.5 block text-[13px] text-muted">{option.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div class="flex flex-col gap-3 sm:flex-row" role="group" aria-label="How your colors look">
        {mode !== 'dark' && <SchemeChip scheme="light" h={accent} />}
        {mode !== 'light' && <SchemeChip scheme="dark" h={accent} />}
      </div>
    </Section>
  );
}
