import { useEffect, useState, type ReactNode } from 'react';
import { AbsoluteFill, continueRender, delayRender, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

export const C = {
  night: 'oklch(13% 0.03 280)',
  deep: 'oklch(9% 0.025 280)',
  iris: 'oklch(59.6% 0.22 292)',
  irisLight: 'oklch(77.32% 0.129 294.81)',
  aqua: 'oklch(77.5% 0.13 222)',
  ink: 'oklch(97.65% 0.005 274.97)',
  muted: 'oklch(71% 0.02 264)',
  glass: 'oklch(20% 0.03 280 / 0.72)',
  line: 'oklch(100% 0 0 / 0.12)'
};

export const DISPLAY = "'Archivo', sans-serif";
export const UI = "'Familjen Grotesk', sans-serif";

// Loads the site's own faces (Archivo with its width axis, Familjen Grotesk)
// before the first frame renders.
export const useFonts = () => {
  const [handle] = useState(() => delayRender('fonts'));
  useEffect(() => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href =
      'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&family=Familjen+Grotesk:wght@400..700&display=block';
    document.head.append(link);
    link.onload = () =>
      Promise.all([
        document.fonts.load(`900 100px Archivo`),
        document.fonts.load(`600 40px "Familjen Grotesk"`)
      ]).then(() => continueRender(handle));
  }, [handle]);
};

export const Backdrop = () => {
  const frame = useFrame();
  const a = frame / 240;
  return (
    <AbsoluteFill style={{ background: C.deep, overflow: 'hidden' }}>
      <div
        style={{
          position: 'absolute',
          inset: -400,
          background: `radial-gradient(40% 45% at ${30 + 12 * Math.sin(a)}% ${35 + 10 * Math.cos(a * 1.3)}%, oklch(45% 0.2 291 / 0.55), transparent 70%),
            radial-gradient(38% 40% at ${72 + 10 * Math.cos(a * 0.8)}% ${68 + 12 * Math.sin(a * 1.1)}%, oklch(55% 0.12 222 / 0.45), transparent 70%),
            radial-gradient(60% 60% at 50% 50%, ${C.night}, ${C.deep})`
        }}
      />
      <AbsoluteFill
        style={{
          backgroundImage: `linear-gradient(${C.line} 1px, transparent 1px), linear-gradient(90deg, ${C.line} 1px, transparent 1px)`,
          backgroundSize: '96px 96px',
          backgroundPosition: `${-frame * 0.6}px ${-frame * 0.3}px`,
          opacity: 0.18,
          maskImage: 'radial-gradient(70% 70% at 50% 50%, black, transparent)'
        }}
      />
    </AbsoluteFill>
  );
};

const useFrame = useCurrentFrame;

// Words rise in one after another, then the line leaves upward.
export const Kinetic = ({
  text,
  size = 120,
  from = 0,
  until,
  color = C.ink,
  accent,
  align = 'left',
  stretch = 75
}: {
  text: string;
  size?: number;
  from?: number;
  until?: number;
  color?: string;
  accent?: string[];
  align?: 'left' | 'center';
  stretch?: number;
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const words = text.split(' ');
  const out = until === undefined ? 0 : interpolate(frame, [until - 8, until], [0, 1], clamp);
  return (
    <div
      style={{
        fontFamily: DISPLAY,
        fontWeight: 900,
        fontStretch: `${stretch}%`,
        fontSize: size,
        lineHeight: 0.92,
        letterSpacing: '-0.01em',
        textTransform: 'uppercase',
        color,
        textAlign: align,
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: align === 'center' ? 'center' : 'flex-start',
        gap: `0 ${size * 0.24}px`,
        opacity: 1 - out,
        transform: `translateY(${-out * 40}px)`,
        filter: `blur(${out * 12}px)`
      }}
    >
      {words.map((word, i) => {
        const s = spring({ frame: frame - from - i * 3, fps, config: { damping: 14, stiffness: 160, mass: 0.7 } });
        const lit = accent?.includes(word.replace(/[.,]/g, ''));
        return (
          <span key={i} style={{ display: 'inline-block', overflow: 'hidden', paddingBottom: size * 0.08 }}>
            <span
              style={{
                display: 'inline-block',
                transform: `translateY(${(1 - s) * 110}%) rotate(${(1 - s) * 8}deg)`,
                background: lit ? `linear-gradient(100deg, ${C.irisLight}, ${C.aqua})` : undefined,
                WebkitBackgroundClip: lit ? 'text' : undefined,
                color: lit ? 'transparent' : undefined
              }}
            >
              {word}
            </span>
          </span>
        );
      })}
    </div>
  );
};

export const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

// A caption chip that sits in a corner while the screen moves.
export const Caption = ({ children, from, until }: { children: ReactNode; from: number; until: number }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (frame < from - 2 || frame > until + 2) return null;
  const s = spring({ frame: frame - from, fps, config: { damping: 16, stiffness: 180 } });
  const out = interpolate(frame, [until - 8, until], [0, 1], clamp);
  return (
    <div
      style={{
        position: 'absolute',
        left: 96,
        bottom: 84,
        padding: '22px 34px 26px',
        borderRadius: 28,
        background: C.glass,
        border: `1px solid ${C.line}`,
        backdropFilter: 'blur(18px)',
        boxShadow: '0 30px 80px -20px oklch(0% 0 0 / 0.6)',
        transform: `translateY(${(1 - s) * 60 + out * -30}px) scale(${0.9 + 0.1 * s})`,
        opacity: s * (1 - out),
        transformOrigin: 'left bottom'
      }}
    >
      <Kinetic text={String(children)} size={64} from={from + 2} stretch={78} />
    </div>
  );
};
