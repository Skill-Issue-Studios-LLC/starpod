// The real site, as last built, beside the settings. A Starpod site built
// by this platform answers 'starpod:ready' from inside the frame; from then
// on every theme change is posted to it and shows at once. A site without
// the bridge just shows its build.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import type { Theme } from '../../server/model';
import { themeCss } from '../../server/site/theme';
import { quietButton, Spinner } from './ui';

const DEVICES = {
  desktop: { width: 1280, height: 800, label: 'Desktop' },
  phone: { width: 390, height: 844, label: 'Phone' }
} as const;
type Device = keyof typeof DEVICES;

type Props = {
  url: string | null;
  /** Bumped when a new build is ready, to reload the frame. */
  version: number;
  theme: Theme;
  /** The theme the shown build was made with. */
  builtTheme: Theme;
  building: boolean;
  /**
   * Why the last preview failed. With no earlier build to show and none
   * building, the preview offers to try again, with this reason if known.
   */
  failed: string | null;
  onRetry: () => void;
  address: string;
  /** The size it opens at. */
  device: Device;
  onClose?: () => void;
};

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

export default function Preview(props: Props) {
  const [device, setDevice] = useState<Device>(props.device);
  // How many times the frame's document said it is ready: each new one
  // (the frame reloaded) needs the theme again. Bridged only while the page
  // now in the frame has said so: each load asks again, and a page the
  // preview's links lead to, without a bridge, never answers.
  const [readies, setReadies] = useState(0);
  const [bridged, setBridged] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });

  const src = props.url && /^https?:/.test(props.url) ? props.url : props.url && `https://${props.url}`;
  const origin = src && originOf(src);

  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setBox({ width: entry.contentRect.width, height: entry.contentRect.height })
    );
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  // Escape inside the frame never reaches this page: the bridge forwards it.
  const close = useRef(props.onClose);
  close.current = props.onClose;
  // A layout effect: listening before the frame can load and say it is ready.
  useLayoutEffect(() => {
    setReadies(0);
    setBridged(false);
    setLoaded(false);
    const listen = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'starpod:ready') {
        setBridged(true);
        setReadies((n) => n + 1);
      }
      if (event.data?.type === 'starpod:escape') close.current?.();
    };
    addEventListener('message', listen);
    return () => removeEventListener('message', listen);
  }, [src, props.version]);

  const css = themeCss(props.theme);
  useEffect(() => {
    if (bridged && origin) {
      frame.current?.contentWindow?.postMessage({ type: 'starpod:theme', css }, origin);
    }
  }, [readies, css]);

  // Desktop fills the frame at a laptop's width; the phone keeps a phone's shape.
  const { width } = DEVICES[device];
  const scale = box.width
    ? device === 'phone'
      ? Math.min(box.width / width, (box.height - 24) / DEVICES.phone.height, 1)
      : Math.min(box.width / width, 1)
    : 0;
  const height = device === 'phone' ? DEVICES.phone.height : scale ? box.height / scale : DEVICES.desktop.height;
  const stale = !bridged && JSON.stringify(props.theme) !== JSON.stringify(props.builtTheme);

  return (
    <div class="flex h-full flex-col gap-3">
      <div class="flex items-center justify-between gap-3">
        <div class="inline-flex rounded-full p-1 ring-1 ring-hair-strong" role="group" aria-label="Preview size">
          {(Object.keys(DEVICES) as Device[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={device === key}
              onClick={() => setDevice(key)}
              class="rounded-full px-3.5 py-1 text-[14px] font-medium text-muted transition hover:text-ink aria-pressed:bg-ink aria-pressed:text-deep"
            >
              {DEVICES[key].label}
            </button>
          ))}
        </div>
        <div class="flex items-center gap-3">
          {src && (
            <a href={src} target="_blank" rel="noopener" class="text-[14px] text-aqua underline-offset-4 hover:underline">
              Open preview
            </a>
          )}
          {/* The frame is out of the tab order; this is the way in for a
              keyboard, seen only when it has focus. */}
          {src && loaded && (
            <button
              type="button"
              onClick={() => frame.current?.focus()}
              class="sr-only rounded-full px-3 py-1 text-[14px] font-semibold text-soft ring-1 ring-hair-strong focus:not-sr-only focus:px-3 focus:py-1"
            >
              Move into the preview
            </button>
          )}
          {props.onClose && (
            <button type="button" data-preview-close onClick={props.onClose} class="rounded-full px-3 py-1 text-[14px] font-semibold text-soft ring-1 ring-hair-strong hover:text-ink">
              Close
            </button>
          )}
        </div>
      </div>

      <div class="frame flex min-h-0 flex-1 flex-col">
        <div class="flex h-9 shrink-0 items-center gap-2 border-b border-hair bg-raised px-3">
          <span class="size-2 rounded-full bg-hair-strong" />
          <span class="size-2 rounded-full bg-hair-strong" />
          <span class="size-2 rounded-full bg-hair-strong" />
          <span class="mx-auto truncate rounded-md bg-night px-3 py-0.5 font-mono text-[12px] text-muted">{props.address}</span>
          <span class="w-8" />
        </div>
        <div ref={stage} class="relative min-h-0 flex-1 overflow-hidden bg-night">
          {src ? (
            <div
              class="absolute top-0 left-1/2 origin-top overflow-hidden bg-night"
              style={{
                width: `${width}px`,
                height: `${height}px`,
                transform: `translateX(-50%) scale(${scale})`,
                borderRadius: device === 'phone' ? '28px' : undefined,
                marginTop: device === 'phone' ? '12px' : undefined
              }}
            >
              {/* Out of the tab order: a whole podcast site's worth of links
                  sits inside it. "Move into the preview" is the way in. */}
              <iframe
                key={`${src}#${props.version}`}
                ref={frame}
                src={src}
                title="Your site, as last built"
                tabIndex={-1}
                onLoad={() => {
                  setLoaded(true);
                  // A new page in the frame: bridged once it says so.
                  setBridged(false);
                  if (origin) frame.current?.contentWindow?.postMessage({ type: 'starpod:hello' }, origin);
                }}
                class="size-full border-0 bg-night"
              />
            </div>
          ) : null}
          {(!src || !loaded) && (
            <div class="absolute inset-0 grid place-items-center bg-night/80 p-6 text-center backdrop-blur-sm">
              {!src && !props.building ? (
                <div class="max-w-sm space-y-4" role="alert">
                  <p class="text-[15px] text-iris">
                    {props.failed ? `Your first preview failed: ${props.failed}` : 'Your first preview didn’t start.'}
                  </p>
                  <button type="button" class={quietButton} onClick={props.onRetry}>
                    Try again
                  </button>
                </div>
              ) : (
                <p class="flex items-center gap-2 text-[15px] text-soft">
                  <Spinner /> {src ? 'Loading your site…' : 'Building your first preview…'}
                </p>
              )}
            </div>
          )}
          {src && loaded && props.building && (
            <p class="absolute top-3 right-3 flex items-center gap-2 rounded-full bg-raised/95 px-3 py-1 text-[13px] text-soft ring-1 ring-hair-strong">
              <Spinner /> Building a new preview…
            </p>
          )}
        </div>
      </div>
      <p class="min-h-5 text-[13px] text-muted" aria-live="polite">
        {bridged
          ? 'Color changes show here as you make them. Other changes show after you update the preview.'
          : stale
            ? 'Your new colors show here after you update the preview.'
            : 'Changes show here after you update the preview.'}
      </p>
    </div>
  );
}
