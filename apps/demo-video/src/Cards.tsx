// The launch's still images: a page straight on, and a few words above it.
import type { ReactNode } from 'react';
import { AbsoluteFill, Img, staticFile, useVideoConfig } from 'remotion';

import { frameAt } from './camera';
import { clips } from './clips';
import { C, Dark, Star, TITLE, useFonts, WORDMARK } from './look';
import { SITE } from './site';

/** One moment of a recording. */
type Moment = { clip: keyof typeof clips; at: number };
export type CardProps = {
  /** Two short lines. The second takes the color. */
  headline: [string, string];
  source: Moment;
};

const PAGE = { width: 1440, height: 900 };

/** A whole page, `width` wide, as a window with light behind it. */
function Page({ width, children }: { width: number; children: ReactNode }) {
  const unit = width / PAGE.width;
  return (
    <div
      style={{
        position: 'relative',
        flexShrink: 0,
        width,
        height: PAGE.height * unit,
        borderRadius: 16 * unit,
        overflow: 'hidden',
        background: C.black,
        boxShadow: `0 0 0 ${1.5 * unit}px oklch(100% 0 0 / 0.16), 0 ${30 * unit}px ${120 * unit}px oklch(45% 0.2 288 / 0.42)`
      }}
    >
      {children}
    </div>
  );
}

const Frame = ({ clip, at }: Moment) => (
  <Img
    src={staticFile(`captures/${clip}/${frameAt(clips[clip].recording.times, at)}.jpg`)}
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
  />
);

const title = (size: number) => ({
  fontFamily: TITLE,
  fontWeight: 580,
  fontSize: size,
  lineHeight: 1,
  letterSpacing: '-0.024em',
  color: C.ink
});

/** A headline over the whole page it is about. */
function Titled({ headline: [first, second], children }: { headline: [string, string]; children: ReactNode }) {
  useFonts();
  const { width, height } = useVideoConfig();
  const size = height * 0.082;
  // The page takes the room the headline leaves.
  const page = Math.min(width * 0.86, (height * 0.745 * PAGE.width) / PAGE.height);
  return (
    <Dark glow={0.9}>
      <AbsoluteFill style={{ alignItems: 'center' }}>
        <div style={{ ...title(size), marginTop: height * 0.062, marginBottom: height * 0.052 }}>
          {first} <span style={{ color: C.aqua }}>{second}</span>
        </div>
        <Page width={page}>{children}</Page>
      </AbsoluteFill>
    </Dark>
  );
}

export const Card = ({ headline, source }: CardProps) => (
  <Titled headline={headline}>
    <Frame {...source} />
  </Titled>
);

/** One page, a band of it in each of four of Studio's colors. */
export function Colors() {
  const looks = ['coral', 'iris', 'rose', 'mint'];
  const edges = [-20, 34, 54, 78, 120];
  return (
    <Titled headline={['Your colors.', 'Your show.']}>
      {looks.map((look, i) => (
        <Img
          key={look}
          src={staticFile(`captures/themes/${look}.jpg`)}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            clipPath: `polygon(${edges[i] + 7}% 0, ${edges[i + 1] + 7.1}% 0, ${edges[i + 1] - 6.9}% 100%, ${edges[i] - 7}% 100%)`
          }}
        />
      ))}
    </Titled>
  );
}

/** YouTube's thumbnail: large words beside a face. */
export function Thumbnail() {
  useFonts();
  const { width, height } = useVideoConfig();
  return (
    <Dark glow={0.9}>
      <div style={{ position: 'absolute', left: width * 0.4, top: height * 0.13 }}>
        <Page width={width * 1.02}>
          <Frame clip="play" at={3.4} />
        </Page>
      </div>
      <div style={{ ...title(width / 12.5), position: 'absolute', left: width * 0.05, top: height * 0.3 }}>
        This is
        <br />a podcast
        <br />
        <span style={{ color: C.aqua }}>website.</span>
      </div>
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

/** Words in the middle, and the top of a page rising under them. */
function Centered({ children, source }: { children: ReactNode; source: Moment }) {
  useFonts();
  const { width, height } = useVideoConfig();
  return (
    <Dark glow={0.9}>
      <AbsoluteFill style={{ alignItems: 'center', textAlign: 'center' }}>
        <div style={{ height: height * 0.56, flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          {children}
        </div>
        <Page width={width * 0.84}>
          <Frame {...source} />
        </Page>
      </AbsoluteFill>
    </Dark>
  );
}

/** The logo and what it is: the first image, and the share image. */
export function Cover() {
  const { width, height } = useVideoConfig();
  const size = Math.min(width / 9.4, height / 5.4);
  return (
    <Centered source={{ clip: 'filter', at: 0.6 }}>
      <Logo size={size} />
      <div style={{ ...title(size * 0.45), marginTop: height * 0.04, fontWeight: 540, lineHeight: 1.06, color: C.soft }}>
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
  const size = Math.min(width / 13, height / 7);
  return (
    <Centered source={{ clip: 'play', at: 9 }}>
      <div style={title(size)}>
        Free and open source.
        <br />
        <span style={{ color: C.aqua }}>Or hosted for $19 a month.</span>
      </div>
      <div style={{ ...title(size * 0.5), marginTop: height * 0.045, fontWeight: 560, color: C.soft }}>{SITE}</div>
    </Centered>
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
