import { useEffect, useState } from 'react';
import { AbsoluteFill, continueRender, delayRender, Easing, interpolate, useCurrentFrame } from 'remotion';

export const C = {
  bg: 'oklch(11% 0.012 280)',
  bgDeep: 'oklch(7.5% 0.01 280)',
  iris: 'oklch(59.6% 0.22 292)',
  irisLight: 'oklch(77.32% 0.129 294.81)',
  aqua: 'oklch(77.5% 0.13 222)',
  ink: 'oklch(97.65% 0.005 274.97)',
  inkSoft: 'oklch(84% 0.012 280)',
  muted: 'oklch(64% 0.018 275)',
  faint: 'oklch(46% 0.015 275)',
  hair: 'oklch(100% 0 0 / 0.09)',
  hairStrong: 'oklch(100% 0 0 / 0.16)'
};

export const DISPLAY = "'Archivo', sans-serif";
export const UI = "'Familjen Grotesk', sans-serif";
export const MONO = "'JetBrains Mono', ui-monospace, Menlo, monospace";

export const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
export const outExpo = Easing.bezier(0.16, 1, 0.3, 1);
export const inOut = Easing.bezier(0.65, 0, 0.35, 1);

// Loads the site's own faces plus a mono for the technical labels before the
// first frame renders.
export const useFonts = () => {
  const [handle] = useState(() => delayRender('fonts'));
  useEffect(() => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href =
      'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&family=Familjen+Grotesk:wght@400..700&family=JetBrains+Mono:wght@400;500&display=block';
    document.head.append(link);
    link.onload = () =>
      Promise.all([
        document.fonts.load(`600 100px Archivo`),
        document.fonts.load(`400 40px "Familjen Grotesk"`),
        document.fonts.load(`500 16px "JetBrains Mono"`)
      ]).then(() => continueRender(handle));
  }, [handle]);
};

// Near-black stage: one soft light behind the product, a hairline grid that
// fades out toward the edges, crosshair marks at a few intersections, grain.
export const Backdrop = () => {
  const frame = useCurrentFrame();
  const breathe = 0.85 + 0.15 * Math.sin(frame / 70);
  const GRID = 120;
  const marks = [
    [3, 2],
    [12, 2],
    [3, 7],
    [12, 7]
  ];
  return (
    <AbsoluteFill style={{ background: C.bgDeep, overflow: 'hidden' }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(55% 50% at 50% 62%, oklch(30% 0.09 285 / ${0.55 * breathe}), transparent 70%),
            radial-gradient(30% 25% at 50% 100%, oklch(45% 0.1 222 / 0.18), transparent 70%),
            ${C.bg}`
        }}
      />
      <AbsoluteFill
        style={{
          backgroundImage: `linear-gradient(${C.hair} 1px, transparent 1px), linear-gradient(90deg, ${C.hair} 1px, transparent 1px)`,
          backgroundSize: `${GRID}px ${GRID}px`,
          backgroundPosition: '0 0',
          opacity: 0.55,
          maskImage: 'radial-gradient(60% 65% at 50% 45%, black, transparent 85%)'
        }}
      />
      {marks.map(([x, y]) => (
        <svg key={`${x}-${y}`} width="17" height="17" style={{ position: 'absolute', left: x * GRID - 8, top: y * GRID - 8, opacity: 0.35 }}>
          <path d="M8.5 0 V17 M0 8.5 H17" stroke={C.inkSoft} strokeWidth="1" />
        </svg>
      ))}
      <svg width="1920" height="1080" style={{ position: 'absolute', inset: 0, opacity: 0.07, mixBlendMode: 'overlay' }}>
        <filter id="grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed={frame % 8} stitchTiles="stitch" />
        </filter>
        <rect width="100%" height="100%" filter="url(#grain)" />
      </svg>
      <AbsoluteFill style={{ background: 'radial-gradient(120% 90% at 50% 50%, transparent 55%, oklch(0% 0 0 / 0.55))' }} />
    </AbsoluteFill>
  );
};

// Words resolve out of a blur one after another; the block blurs away at
// `until`.
export const Reveal = ({
  text,
  from = 0,
  until,
  size,
  weight = 600,
  color = C.ink,
  gradient = false,
  font = DISPLAY,
  tracking = '-0.035em',
  stagger = 2.5,
  align = 'left'
}: {
  text: string;
  from?: number;
  until?: number;
  size: number;
  weight?: number;
  color?: string;
  gradient?: boolean;
  font?: string;
  tracking?: string;
  stagger?: number;
  align?: 'left' | 'center';
}) => {
  const frame = useCurrentFrame();
  const out = until === undefined ? 0 : interpolate(frame, [until - 10, until], [0, 1], { ...clamp, easing: Easing.in(Easing.cubic) });
  return (
    <div
      style={{
        fontFamily: font,
        fontWeight: weight,
        fontSize: size,
        lineHeight: 1.04,
        letterSpacing: tracking,
        color,
        textAlign: align,
        opacity: 1 - out,
        filter: out ? `blur(${out * 10}px)` : undefined
      }}
    >
      {text.split(' ').map((word, i) => {
        const k = interpolate(frame, [from + i * stagger, from + i * stagger + 16], [0, 1], { ...clamp, easing: outExpo });
        return (
          <span
            key={i}
            style={{
              display: 'inline-block',
              marginRight: '0.24em',
              opacity: k,
              filter: k < 1 ? `blur(${(1 - k) * 12}px)` : undefined,
              transform: `translateY(${(1 - k) * 0.28}em)`,
              ...(gradient
                ? {
                    background: `linear-gradient(180deg, ${C.ink} 30%, oklch(72% 0.03 280))`,
                    WebkitBackgroundClip: 'text',
                    color: 'transparent'
                  }
                : {})
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

// A small mono label: "02 — EPISODE EXPLORER", typed on.
export const Eyebrow = ({ n, label, from, until, align = 'left' }: { n?: string; label: string; from: number; until?: number; align?: 'left' | 'center' }) => {
  const frame = useCurrentFrame();
  const chars = Math.round(interpolate(frame, [from, from + label.length * 0.9], [0, label.length], clamp));
  const k = interpolate(frame, [from, from + 10], [0, 1], { ...clamp, easing: outExpo });
  const out = until === undefined ? 0 : interpolate(frame, [until - 10, until], [0, 1], clamp);
  return (
    <div
      style={{
        fontFamily: MONO,
        fontWeight: 500,
        fontSize: 15,
        letterSpacing: '0.16em',
        textTransform: 'uppercase',
        color: C.muted,
        display: 'flex',
        justifyContent: align === 'center' ? 'center' : 'flex-start',
        alignItems: 'center',
        gap: 14,
        opacity: k * (1 - out)
      }}
    >
      {n && <span style={{ color: C.aqua }}>{n}</span>}
      {n && <span style={{ width: 28 * k, height: 1, background: C.hairStrong }} />}
      <span>
        {label.slice(0, chars)}
        <span style={{ opacity: chars < label.length ? 1 : 0, color: C.aqua }}>_</span>
      </span>
    </div>
  );
};

// Eyebrow, headline and an optional line of detail, as one block.
export const Title = ({
  n,
  eyebrow,
  text,
  sub,
  from,
  until,
  align = 'center',
  size = 68,
  style
}: {
  n?: string;
  eyebrow: string;
  text: string;
  sub?: string;
  from: number;
  until: number;
  align?: 'left' | 'center';
  size?: number;
  style?: React.CSSProperties;
}) => {
  const frame = useCurrentFrame();
  if (frame < from - 1 || frame > until + 1) return null;
  return (
    <div
      style={{
        position: 'absolute',
        display: 'flex',
        flexDirection: 'column',
        gap: 18,
        alignItems: align === 'center' ? 'center' : 'flex-start',
        ...(align === 'center' ? { left: 0, right: 0, top: 84 } : {}),
        ...style
      }}
    >
      <Eyebrow n={n} label={eyebrow} from={from} until={until} align={align} />
      <Reveal text={text} from={from + 4} until={until} size={size} gradient align={align} />
      {sub && <Reveal text={sub} from={from + 12} until={until} size={25} weight={400} font={UI} tracking="0" color={C.muted} stagger={1} align={align} />}
    </div>
  );
};

// Darkens the top of the frame so a title reads over a zoomed screen.
export const TopScrim = () => (
  <AbsoluteFill
    style={{
      background: `linear-gradient(180deg, ${C.bg} 0, oklch(11% 0.012 280 / 0.92) 150px, transparent 330px)`,
      pointerEvents: 'none'
    }}
  />
);
