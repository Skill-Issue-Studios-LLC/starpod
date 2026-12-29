// The launch's still images, shot with the film's camera.
import type { ReactNode } from 'react';
import { AbsoluteFill, Img, staticFile, useVideoConfig } from 'remotion';

import { Sheet, Shot, type Lens, type Pose } from './camera';
import { clips } from './clips';
import { C, Dark, Star, TITLE, useFonts, WORDMARK } from './look';
import { SITE } from './site';

type View = Omit<Pose, 't'>;

/** One moment of a recording. */
type Moment = { clip: keyof typeof clips; at: number; pointer?: boolean };
export type CardProps = {
  /** Two short lines. The second takes the color. */
  headline?: [string, string];
  source: Moment;
  view: View;
  lens?: Lens;
};

const PAGE = { width: 1440, height: 900 };

/** Poses are set for a frame of 1270 by 760, and scale to cover any other. */
const cover = (width: number, height: number) => Math.max(width / 1270, height / 760);

function Scene({ source, view, lens }: Pick<CardProps, 'source' | 'view' | 'lens'>) {
  const { width, height } = useVideoConfig();
  const k = cover(width, height);
  const poses = [{ t: 0, ...view, s: view.s * k, dx: (view.dx ?? 0) * k, dy: (view.dy ?? 0) * k }];
  return (
    <Shot
      clip={clips[source.clip]}
      pace={[[0, source.at], [1, source.at + 1]]}
      pointer={source.pointer ?? false}
      poses={poses}
      lens={lens}
    />
  );
}

function Headline({ lines: [first, second] }: { lines: [string, string] }) {
  const { width, height } = useVideoConfig();
  const size = Math.min(width / 13.2, height / 6.4);
  return (
    <>
      <AbsoluteFill
        style={{ background: `radial-gradient(74% 74% at 4% 104%, ${C.black} 46%, oklch(5% 0.012 280 / 0.86) 66%, transparent 100%)` }}
      />
      <div
        style={{
          position: 'absolute',
          left: width * 0.05,
          bottom: width * 0.044,
          fontFamily: TITLE,
          fontWeight: 580,
          fontSize: size,
          lineHeight: 0.98,
          letterSpacing: '-0.026em',
          color: C.ink
        }}
      >
        {first}
        <br />
        <span style={{ color: C.aqua }}>{second}</span>
      </div>
    </>
  );
}

export function Card({ headline, source, view, lens }: CardProps) {
  useFonts();
  return (
    <Dark glow={0.7}>
      <Scene source={source} view={view} lens={lens} />
      {headline && <Headline lines={headline} />}
    </Dark>
  );
}

export function Logo({ size }: { size: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: size * 0.2 }}>
      <Star size={size * 0.8} />
      <div style={{ fontFamily: WORDMARK, fontWeight: 620, fontSize: size, letterSpacing: '-0.045em', lineHeight: 1, color: C.ink }}>Starpod</div>
    </div>
  );
}

/** Words in the middle, over a page that falls away behind them. */
function Centered({ children, source, view }: { children: ReactNode; source: CardProps['source']; view: View }) {
  useFonts();
  return (
    <Dark glow={0.9}>
      <Scene source={source} view={view} lens={{ blur: 0, light: 1700 }} />
      <AbsoluteFill
        style={{ background: `radial-gradient(90% 74% at 50% 24%, ${C.black} 34%, oklch(5% 0.012 280 / 0.86) 56%, transparent 100%)` }}
      />
      <AbsoluteFill style={{ alignItems: 'center', textAlign: 'center' }}>{children}</AbsoluteFill>
    </Dark>
  );
}

const LYING: View = { x: 720, y: 330, s: 0.86, rx: 52, dy: 215 };

/** The logo and what it is: the first image, and the share image. */
export function Cover() {
  const { width, height } = useVideoConfig();
  const size = Math.min(width / 9.4, height / 5);
  return (
    <Centered source={{ clip: 'filter', at: 0.6 }} view={LYING}>
      <div style={{ marginTop: height * 0.15 }}>
        <Logo size={size} />
      </div>
      <div
        style={{ marginTop: height * 0.045, fontFamily: TITLE, fontWeight: 540, fontSize: size * 0.45, lineHeight: 1.06, letterSpacing: '-0.02em', color: C.soft }}
      >
        A beautiful website for your podcast,
        <br />
        made from the feed you already have.
      </div>
    </Centered>
  );
}

/** The last image: the offer and the address. */
export function Closing() {
  const { width, height } = useVideoConfig();
  const size = Math.min(width / 13, height / 6.4);
  return (
    <Centered source={{ clip: 'play', at: 9 }} view={{ ...LYING, y: 300 }}>
      <div style={{ marginTop: height * 0.14, fontFamily: TITLE, fontWeight: 580, fontSize: size, lineHeight: 0.98, letterSpacing: '-0.026em', color: C.ink }}>
        Free and open source.
        <br />
        <span style={{ color: C.aqua }}>Or hosted for $19 a month.</span>
      </div>
      <div style={{ marginTop: height * 0.06, fontFamily: TITLE, fontWeight: 560, fontSize: size * 0.5, color: C.soft }}>{SITE}</div>
    </Centered>
  );
}

/** One page, a band of it in each of four of Studio's colors. */
export function Colors() {
  useFonts();
  const { width, height } = useVideoConfig();
  const k = cover(width, height);
  const looks = ['coral', 'iris', 'rose', 'mint'];
  const edges = [-20, 34, 54, 78, 120];
  return (
    <Dark glow={0.7}>
      <Sheet
        {...PAGE}
        poses={[{ t: 0, x: 720, y: 400, s: 0.98 * k, rx: 14, ry: -20, rz: 4, dx: 70 * k, dy: -40 * k }]}
        lens={{ light: 2600 }}
      >
        {looks.map((look, i) => (
          <Img
            key={look}
            src={staticFile(`captures/themes/${look}.jpg`)}
            style={{
              position: 'absolute',
              ...PAGE,
              clipPath: `polygon(${edges[i] + 7}% 0, ${edges[i + 1] + 7.1}% 0, ${edges[i + 1] - 6.9}% 100%, ${edges[i] - 7}% 100%)`
            }}
          />
        ))}
      </Sheet>
      <Headline lines={['Your colors.', 'Your show.']} />
    </Dark>
  );
}

/** The star alone, for listings. */
export function Icon() {
  const { width } = useVideoConfig();
  return (
    <AbsoluteFill
      style={{
        justifyContent: 'center',
        alignItems: 'center',
        background: `radial-gradient(70% 62% at 50% 104%, oklch(46% 0.21 290), transparent 78%), oklch(12% 0.025 282)`
      }}
    >
      <Star size={width * 0.7} style={{ filter: `drop-shadow(0 0 ${width * 0.09}px oklch(77.5% 0.13 222 / 0.55))` }} />
    </AbsoluteFill>
  );
}
