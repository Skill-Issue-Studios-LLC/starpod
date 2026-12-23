import type { ReactNode } from 'react';
import { AbsoluteFill, OffthreadVideo, staticFile } from 'remotion';
import agents from '../public/captures/agents.json';
import { SITE } from './site';
import { C, DISPLAY, MONO, UI, useFonts } from './ui';

const FPS = 30;
const PAGE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

const Star = ({ size }: { size: number }) => (
  <svg viewBox="0 0 32 32" width={size} height={size} fill={C.aqua}>
    <path d="M16 1.5c1.3 8.9 5.9 13.5 14.5 14.5C21.9 17 17.3 21.6 16 30.5 14.7 21.6 10.1 17 1.5 16 10.1 15 14.7 10.4 16 1.5Z" />
  </svg>
);

const Ground = ({ children }: { children: ReactNode }) => {
  useFonts();
  return (
    <AbsoluteFill
      style={{
        fontFamily: UI,
        color: C.ink,
        background: `radial-gradient(60% 60% at 50% 70%, oklch(32% 0.12 288 / 0.7), transparent 75%), ${C.bg}`
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

const Headline = ({ text, size }: { text: string; size: number }) => (
  <div style={{ fontFamily: DISPLAY, fontWeight: 620, fontSize: size, lineHeight: 1.04, letterSpacing: '-0.035em', textWrap: 'balance' }}>{text}</div>
);

// One moment of a recording in a plain window, whole, scaled to a width.
const Shot = ({ name, at, width, device = PAGE }: { name: string; at: number; width: number; device?: typeof PAGE }) => {
  const scale = width / device.width;
  const phone = device === PHONE;
  return (
    <div
      style={{
        width,
        height: device.height * scale,
        flexShrink: 0,
        borderRadius: phone ? 30 : 10,
        overflow: 'hidden',
        boxShadow: `0 0 0 ${phone ? 6 : 1}px ${phone ? 'oklch(20% 0.01 280)' : C.hairStrong}, 0 30px 80px -20px oklch(0% 0 0 / 0.85), 0 0 140px -30px oklch(59.6% 0.22 292 / 0.45)`
      }}
    >
      <OffthreadVideo src={staticFile(`captures/${name}.mp4`)} startFrom={Math.round(at * FPS)} muted style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
};

const Column = ({ children, gap, pad }: { children: ReactNode; gap: number; pad: number }) => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap, padding: pad }}>{children}</AbsoluteFill>
);

// The link preview.
export const Og = () => (
  <Ground>
    <AbsoluteFill style={{ flexDirection: 'row', alignItems: 'center', gap: 44, padding: '0 0 0 60px' }}>
      <div style={{ width: 400, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontFamily: DISPLAY, fontWeight: 620, fontSize: 32, letterSpacing: '-0.03em' }}>
          <Star size={32} />
          Starpod
        </div>
        <Headline text="A website as good as your podcast." size={56} />
        <div style={{ fontSize: 25, lineHeight: 1.4, color: C.inkSoft }}>Video, a transcript that follows along, and search. All from your feed.</div>
      </div>
      <Shot name="episode" at={14.2} width={660} />
    </AbsoluteFill>
  </Ground>
);

export type CardProps = { headline: string; shot: string; at: number };

// A gallery card: one claim over the moment that shows it.
export const Card = ({ headline, shot, at }: CardProps) => (
  <Ground>
    <Column gap={30} pad={30}>
      <Headline text={headline} size={48} />
      <Shot name={shot} at={at} width={940} />
    </Column>
  </Ground>
);

export const PhoneCard = () => (
  <Ground>
    <AbsoluteFill style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 70 }}>
      <div style={{ width: 460 }}>
        <Headline text="Just as good on a phone." size={68} />
      </div>
      {[2, 6.5].map((at) => (
        <Shot key={at} name="phone" at={at} width={290} device={PHONE} />
      ))}
    </AbsoluteFill>
  </Ground>
);

export const AgentsCard = () => (
  <Ground>
    <Column gap={30} pad={40}>
      <Headline text="Assistants can read it, quote it and link back." size={48} />
      <div
        style={{
          width: 1000,
          padding: '30px 36px',
          borderRadius: 12,
          textAlign: 'left',
          fontFamily: MONO,
          fontSize: 19,
          lineHeight: 1.75,
          color: C.muted,
          background: 'oklch(13.5% 0.012 280)',
          boxShadow: `inset 0 0 0 1px ${C.hairStrong}`
        }}
      >
        <div style={{ color: C.ink }}>
          <span style={{ color: C.aqua }}>$ </span>curl https://whiskey.fm/llms.txt
        </div>
        {agents.llms
          .filter((line: string) => line.trim())
          .slice(0, 12)
          .map((line: string) => (
            <div key={line} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: line.startsWith('#') ? C.ink : undefined }}>
              {line}
            </div>
          ))}
      </div>
    </Column>
  </Ground>
);

// The square post image.
export const Square = () => (
  <Ground>
    <Column gap={56} pad={50}>
      <Headline text="Your podcast’s transcript should follow along." size={82} />
      <Shot name="episode" at={14.2} width={980} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 32, color: C.inkSoft }}>
        <Star size={30} />
        {SITE}
      </div>
    </Column>
  </Ground>
);

export const Thumbnail = () => (
  <Ground>
    <Column gap={0} pad={0}>
      <Star size={150} />
    </Column>
  </Ground>
);
