// The film's colors, type and moving text.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { AbsoluteFill, continueRender, delayRender, Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';

// The accents and ink are Starpod's (packages/starpod/src/styles/tokens.css).
export const C = {
  black: 'oklch(5% 0.012 280)',
  iris: 'oklch(59.6% 0.22 292)',
  irisSoft: 'oklch(77.32% 0.129 294.81)',
  aqua: 'oklch(77.5% 0.13 222)',
  ink: 'oklch(97.65% 0.005 274.97)',
  soft: 'oklch(80% 0.016 280)',
  muted: 'oklch(64% 0.018 275)'
};

/** The face the sites set their titles in. */
export const TITLE = "'Afacad', sans-serif";
/** Starpod's wordmark, as on starpod.studio. */
export const WORDMARK = "'Archivo', sans-serif";

/** Frames a second in the finished film. */
export const FPS = 60;

export const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
export const settle = Easing.bezier(0.16, 1, 0.3, 1);
export const glide = Easing.bezier(0.62, 0, 0.12, 1);

/** Seconds since the enclosing sequence began. */
export const useSeconds = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const drawings = fps / FPS;
  if (drawings <= 1) return frame / fps;
  // Several drawings make one frame. They fall in its first half, as a film
  // camera's shutter is open for half of each.
  return (Math.floor(frame / drawings) + (0.5 * (frame % drawings)) / drawings) / FPS;
};

/** The time of the whole frame. The page changes with it, as on a screen, so only the camera blurs. */
export const useScreenSeconds = () => {
  const t = useSeconds();
  return Math.floor(t * FPS + 1e-6) / FPS;
};

/** Holds rendering until the faces are in. */
export function useFonts() {
  const [handle] = useState(() => delayRender('fonts'));
  useEffect(() => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href =
      'https://fonts.googleapis.com/css2?family=Afacad:wght@400..700&family=Archivo:wdth,wght@62..125,100..900&display=block';
    link.onload = () =>
      Promise.all(['500 100px Afacad', '600 100px Afacad', '600 100px Archivo'].map((face) => document.fonts.load(face))).then(() =>
        continueRender(handle)
      );
    document.head.append(link);
  }, [handle]);
}

/** Words rise out of a blur one after another, and leave together. */
export function Words({
  text,
  from = 0,
  until = 1e6,
  size,
  color = C.ink,
  style
}: {
  text: string;
  from?: number;
  until?: number;
  size: number;
  color?: string;
  style?: CSSProperties;
}) {
  const t = useSeconds();
  const leave = interpolate(t, [until - 0.22, until], [0, 1], { ...clamp, easing: Easing.in(Easing.quad) });
  return (
    <div
      style={{
        fontFamily: TITLE,
        fontWeight: 560,
        fontSize: size,
        lineHeight: 1.02,
        letterSpacing: '-0.022em',
        color,
        opacity: 1 - leave,
        ...style
      }}
    >
      {text.split(' ').map((word, i) => {
        const k = interpolate(t, [from + i * 0.055, from + i * 0.055 + 0.6], [0, 1], { ...clamp, easing: settle });
        return (
          <span
            key={i}
            style={{
              display: 'inline-block',
              whiteSpace: 'pre',
              opacity: k,
              transform: `translateY(${(1 - k) * 0.42}em)`,
              filter: k < 0.99 ? `blur(${(1 - k) * 0.12 * size}px)` : undefined
            }}
          >
            {word}{' '}
          </span>
        );
      })}
    </div>
  );
}

/** What a shot shows, in a few words over its lower edge. */
export function Caption({ text, from = 0.15, until }: { text: string; from?: number; until?: number }) {
  const { width, height } = useVideoConfig();
  const tall = height > width;
  const t = useSeconds();
  const shade = interpolate(t, [from - 0.15, from + 0.35], [0, 1], clamp);
  return (
    <>
      <AbsoluteFill
        style={{
          opacity: shade,
          background: `radial-gradient(${tall ? '110% 50% at 50%' : '78% 60% at 14%'} 106%, ${C.black} 34%, oklch(5% 0.012 280 / 0.8) 58%, transparent 100%)`
        }}
      />
      <Words
        text={text}
        from={from}
        until={until}
        size={tall ? 92 : 92}
        style={
          tall
            ? { position: 'absolute', left: 60, right: 60, bottom: 190, textAlign: 'center' }
            : { position: 'absolute', left: 100, bottom: 88 }
        }
      />
    </>
  );
}

export const Star = ({ size, style }: { size: number; style?: CSSProperties }) => (
  <svg viewBox="0 0 32 32" width={size} height={size} fill={C.aqua} style={style}>
    <path d="M16 1.5c1.3 8.9 5.9 13.5 14.5 14.5C21.9 17 17.3 21.6 16 30.5 14.7 21.6 10.1 17 1.5 16 10.1 15 14.7 10.4 16 1.5Z" />
  </svg>
);

/** Black, with one violet light low behind whatever is on it. */
export const Dark = ({ glow = 0.5, children }: { glow?: number; children?: ReactNode }) => (
  <AbsoluteFill
    style={{ background: `radial-gradient(58% 60% at 50% 108%, oklch(38% 0.17 288 / ${glow}), transparent 75%), ${C.black}` }}
  >
    {children}
  </AbsoluteFill>
);
