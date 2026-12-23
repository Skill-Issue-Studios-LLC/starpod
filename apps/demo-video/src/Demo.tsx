import type { ReactNode } from 'react';
import { AbsoluteFill, Easing, interpolate, OffthreadVideo, Sequence, staticFile, useCurrentFrame } from 'remotion';
import agents from '../public/captures/agents.json';
import episode from '../public/captures/episode.json';
import home from '../public/captures/home.json';
import phone from '../public/captures/phone.json';
import search from '../public/captures/search.json';
import { Screen } from './Screen';
import { SITE } from './site';
import { Backdrop, C, clamp, DISPLAY, Eyebrow, inOut, MONO, outExpo, Reveal, Title, TopScrim, UI, useFonts } from './ui';

const FPS = 30;

// Where a capture's nth click landed, for callouts around what was clicked.
const clicked = (capture: { events: { type: string; x: number; y: number }[] }, n: number) =>
  capture.events.filter((e) => e.type === 'click')[n];
const OVERLAP = 18;

// Each scene's length in frames, in order. Neighbors overlap by OVERLAP and
// dissolve through a blur.
const SCENES = {
  intro: 110,
  home: 300,
  episode: 290,
  live: 250,
  search: 390,
  phone: 210,
  themes: 240,
  agents: 220,
  outro: 180
};

const starts = Object.entries(SCENES).reduce<Record<string, number>>((acc, [key, len], i, all) => {
  acc[key] = i === 0 ? 0 : acc[all[i - 1][0]] + all[i - 1][1] - OVERLAP;
  return acc;
}, {});
export const DURATION = Object.values(SCENES).reduce((a, b) => a + b, 0) - OVERLAP * (Object.keys(SCENES).length - 1);

// A soft dissolve: the scene resolves out of a blur and leaves into one,
// with a hair of scale so the cut feels like a focus pull.
const Dissolve = ({ len, children, first, last }: { len: number; children: ReactNode; first?: boolean; last?: boolean }) => {
  const frame = useCurrentFrame();
  const enter = first ? 1 : interpolate(frame, [0, OVERLAP], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const exit = last ? 0 : interpolate(frame, [len - OVERLAP, len], [0, 1], { ...clamp, easing: Easing.in(Easing.cubic) });
  const blur = (1 - enter) * 14 + exit * 14;
  return (
    <AbsoluteFill
      style={{
        opacity: enter * (1 - exit),
        transform: `scale(${1 + (1 - enter) * 0.025 - exit * 0.02})`,
        filter: blur > 0.05 ? `blur(${blur}px)` : undefined
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

const names = Object.keys(SCENES);
const Scene = ({ name, children }: { name: keyof typeof SCENES; children: ReactNode }) => (
  <Sequence from={starts[name]} durationInFrames={SCENES[name]} name={name}>
    <Dissolve len={SCENES[name]} first={name === names[0]} last={name === names[names.length - 1]}>
      {children}
    </Dissolve>
  </Sequence>
);

// Fades the lower edge of the stage into the backdrop, so screens that run
// off the frame dissolve instead of being cut.
const BottomFade = () => (
  <AbsoluteFill style={{ background: `linear-gradient(0deg, ${C.bgDeep} 0, transparent 140px)`, pointerEvents: 'none' }} />
);

const Intro = () => {
  const frame = useCurrentFrame();
  const line = interpolate(frame, [30, 70], [0, 1], { ...clamp, easing: outExpo });
  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 30 }}>
      <Eyebrow label="Introducing" from={4} until={104} align="center" />
      <Reveal text="Starpod" from={10} until={104} size={230} tracking="-0.055em" gradient align="center" />
      <div style={{ width: 520 * line, height: 1, background: `linear-gradient(90deg, transparent, ${C.hairStrong}, transparent)` }} />
      <Reveal
        text="Podcast websites, generated from your feed."
        from={26}
        until={104}
        size={30}
        weight={400}
        font={UI}
        tracking="0"
        color={C.muted}
        stagger={1.5}
        align="center"
      />
    </AbsoluteFill>
  );
};

// One screen, three themes. A hairline sweeps across and wipes each look
// into the next.
const Themes = () => {
  const frame = useCurrentFrame();
  const looks = [
    { file: 'theme-mint', label: 'Mint' },
    { file: 'theme-dark', label: 'Midnight' },
    { file: 'theme-amber', label: 'Amber' }
  ];
  const W = 1440;
  const H = 900;
  const s = 0.74 * interpolate(frame, [0, 240], [1, 1.03]);
  const wipes = [interpolate(frame, [70, 112], [0, 1], { ...clamp, easing: inOut }), interpolate(frame, [150, 192], [0, 1], { ...clamp, easing: inOut })];
  const active = wipes[1] > 0.5 ? 2 : wipes[0] > 0.5 ? 1 : 0;
  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          left: 960 - W / 2,
          top: 632 - H / 2,
          width: W,
          height: H,
          transform: `scale(${s})`,
          borderRadius: 12,
          overflow: 'hidden',
          boxShadow: `0 0 0 ${1 / s}px oklch(100% 0 0 / 0.14), 0 50px 140px -30px oklch(0% 0 0 / 0.85), 0 0 200px -40px oklch(59.6% 0.22 292 / 0.28)`
        }}
      >
        {looks.map((look, i) => {
          const reveal = i === 0 ? 1 : wipes[i - 1];
          return (
            <div key={look.file} style={{ position: 'absolute', inset: 0, clipPath: `inset(0 0 0 ${(1 - reveal) * 100}%)` }}>
              <OffthreadVideo src={staticFile(`captures/${look.file}.mp4`)} playbackRate={0.7} muted style={{ width: W, height: H, display: 'block' }} />
            </div>
          );
        })}
        {wipes.map((k, i) =>
          k > 0 && k < 1 ? (
            <div
              key={i}
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: `${(1 - k) * 100}%`,
                width: 2 / s,
                background: C.aqua,
                boxShadow: `0 0 ${24 / s}px ${4 / s}px oklch(77.5% 0.13 222 / 0.6)`
              }}
            />
          ) : null
        )}
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 1000, display: 'flex', justifyContent: 'center', gap: 36 }}>
        {looks.map((look, i) => (
          <div
            key={look.file}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontFamily: MONO,
              fontSize: 15,
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
              color: i === active ? C.ink : C.faint,
              opacity: interpolate(frame, [14 + i * 4, 30 + i * 4], [0, 1], clamp)
            }}
          >
            <span style={{ width: 7, height: 7, borderRadius: 4, background: i === active ? C.aqua : C.faint }} />
            {look.label}
          </div>
        ))}
      </div>
      <TopScrim />
      <Title n="11" eyebrow="Theming" text="Your brand, your colors." sub="Every color is a token. Change a few, restyle the whole site." from={12} until={232} />
    </AbsoluteFill>
  );
};

const Agents = () => {
  const frame = useCurrentFrame();
  const command = 'curl https://whiskey.fm/llms.txt';
  const typed = Math.floor(interpolate(frame, [24, 54], [0, command.length], clamp));
  const lines = agents.llms.filter((line: string) => line.trim()).slice(0, 13);
  const k = interpolate(frame, [6, 30], [0, 1], { ...clamp, easing: outExpo });
  const lineColor = (line: string) => (line.startsWith('#') ? C.ink : line.startsWith('>') ? C.aqua : line.startsWith('-') ? C.inkSoft : C.muted);
  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          left: 860,
          top: 270,
          width: 930,
          height: 540,
          borderRadius: 14,
          background: 'oklch(13.5% 0.012 280 / 0.96)',
          boxShadow: `inset 0 0 0 1px ${C.hairStrong}, 0 50px 140px -30px oklch(0% 0 0 / 0.85), 0 0 200px -40px oklch(77.5% 0.13 222 / 0.22)`,
          transform: `translateY(${(1 - k) * 40}px)`,
          opacity: k,
          overflow: 'hidden'
        }}
      >
        <div style={{ height: 44, display: 'flex', alignItems: 'center', gap: 8, padding: '0 18px', borderBottom: `1px solid ${C.hair}` }}>
          {[0, 1, 2].map((i) => (
            <span key={i} style={{ width: 11, height: 11, borderRadius: 6, background: 'oklch(32% 0.01 280)' }} />
          ))}
          <span style={{ margin: '0 auto', fontFamily: MONO, fontSize: 13, color: C.faint, letterSpacing: '0.04em' }}>zsh — 120×36</span>
          <span style={{ width: 49 }} />
        </div>
        <div style={{ padding: '26px 34px', fontFamily: MONO, fontSize: 19, lineHeight: 1.75 }}>
          <div style={{ color: C.ink }}>
            <span style={{ color: C.aqua }}>❯ </span>
            {command.slice(0, typed)}
            <span style={{ display: 'inline-block', width: 10, height: 21, marginLeft: 2, verticalAlign: -3, background: C.inkSoft, opacity: typed < command.length || frame % 30 < 15 ? 0.8 : 0 }} />
          </div>
          {lines.map((line: string, i: number) => {
            const at = 64 + i * 4;
            return (
              <div
                key={i}
                style={{
                  color: lineColor(line),
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  opacity: interpolate(frame, [at, at + 8], [0, 1], clamp)
                }}
              >
                {line}
              </div>
            );
          })}
        </div>
      </div>
      <Title
        n="12"
        eyebrow="Agent ready"
        text="Readable by AI, too."
        sub="Markdown twins of every page, llms.txt and a JSON API."
        from={10}
        until={212}
        align="left"
        size={72}
        style={{ left: 130, top: 420, width: 700 }}
      />
    </AbsoluteFill>
  );
};

const Outro = () => {
  const frame = useCurrentFrame();
  const pill = interpolate(frame, [44, 70], [0, 1], { ...clamp, easing: outExpo });
  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 26 }}>
      <Reveal text="Starpod" from={6} size={150} tracking="-0.05em" gradient align="center" />
      <Reveal text="Open source, or hosted for $19 a month." from={22} size={34} weight={400} font={UI} tracking="0" color={C.muted} stagger={2} align="center" />
      <div
        style={{
          marginTop: 34,
          padding: '14px 26px',
          borderRadius: 999,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          fontFamily: MONO,
          fontWeight: 500,
          fontSize: 22,
          letterSpacing: '0.02em',
          color: C.ink,
          background: 'oklch(16% 0.015 280 / 0.8)',
          boxShadow: `inset 0 0 0 1px ${C.hairStrong}, 0 0 80px -10px oklch(77.5% 0.13 222 / ${0.35 * pill})`,
          opacity: pill,
          transform: `translateY(${(1 - pill) * 14}px)`,
          filter: pill < 1 ? `blur(${(1 - pill) * 8}px)` : undefined
        }}
      >
        <span style={{ width: 8, height: 8, borderRadius: 4, background: C.aqua, boxShadow: `0 0 12px ${C.aqua}` }} />
        {SITE}
      </div>
    </AbsoluteFill>
  );
};

// Fades the whole film in from black and back out at the end.
const Bookends = () => {
  const frame = useCurrentFrame();
  const o = Math.max(interpolate(frame, [0, 20], [1, 0], clamp), interpolate(frame, [DURATION - 30, DURATION], [0, 1], clamp));
  return <AbsoluteFill style={{ background: 'black', opacity: o, pointerEvents: 'none' }} />;
};

export const Demo = () => {
  useFonts();
  return (
    <AbsoluteFill style={{ fontFamily: DISPLAY }}>
      <Backdrop />
      <Scene name="intro">
        <Intro />
      </Scene>

      <Scene name="home">
        <Screen
          name="home"
          capture={home}
          from={0.2}
          rate={1.45}
          poses={[
            { at: 0.2, s: 0.9, fx: 720, fy: 450, rx: 16 },
            { at: 3.2, s: 1.0, fx: 720, fy: 450 },
            { at: 11.4, s: 1.0, fx: 720, fy: 450 },
            { at: 12.8, s: 1.5, fx: 740, fy: 560 },
            { at: 15.6, s: 1.5, fx: 740, fy: 560 }
          ]}
          callouts={[{ from: 12.4, until: 15.2, x: 318, y: clicked(home, 0).y - 20, w: 858, h: 40, label: 'Client-side filter' }]}
        />
        <BottomFade />
        <TopScrim />
        <Title n="01" eyebrow="Generated from RSS" text="Your feed in. A whole site out." sub="Point Starpod at a feed. Get a fast, static Astro site." from={16} until={156} />
        <Title n="02" eyebrow="Episode explorer" text="Every episode, a keystroke away." sub="Filter by guest, year and format as you type." from={168} until={294} />
      </Scene>

      <Scene name="episode">
        <Screen
          name="episode"
          capture={episode}
          from={1.2}
          rate={1.05}
          poses={[
            { at: 1.2, s: 1.0, fx: 720, fy: 450 },
            { at: 5.8, s: 1.0, fx: 720, fy: 450 },
            { at: 7.0, s: 1.6, fx: 560, fy: 620 },
            { at: 8.6, s: 1.6, fx: 560, fy: 620 },
            { at: 9.8, s: 1.0, fx: 720, fy: 450 }
          ]}
          callouts={[{ from: 7.2, until: 8.9, x: clicked(episode, 1).x - 32, y: clicked(episode, 1).y - 11, w: 64, h: 22, label: 'Seek', side: 'top' }]}
        />
        <BottomFade />
        <TopScrim />
        <Title n="03" eyebrow="Video first" text="Episodes you can watch." sub="HLS video from your feed, in one persistent player." from={14} until={138} />
        <Title n="04" eyebrow="Timestamps" text="Click any line. Jump right there." from={152} until={284} />
      </Scene>

      <Scene name="live">
        <Screen
          name="episode"
          capture={episode}
          from={10.4}
          rate={1.6}
          poses={[
            { at: 10.4, s: 1.0, fx: 720, fy: 450 },
            { at: 11.6, s: 1.35, fx: 1010, fy: 470 },
            { at: 14.9, s: 1.35, fx: 1010, fy: 470 },
            { at: 16.0, s: 1.0, fx: 720, fy: 450 },
            { at: 23.8, s: 1.0, fx: 720, fy: 450 }
          ]}
          callouts={[
            { from: 11.9, until: 14.8, x: 906, y: 388, w: 420, h: 240, label: 'Live cue · /api/cues/262.json' },
            { from: 15.5, until: 16.7, x: 907, y: 47, w: 206, h: 38, label: 'Layout', side: 'bottom' }
          ]}
        />
        <BottomFade />
        <TopScrim />
        <Title n="05" eyebrow="Live transcript" text="The transcript plays along." sub="Timed cues, synced to the video, line by line." from={12} until={120} />
        <Title n="06" eyebrow="Watch · Balanced · Read" text="Watch it. Or read it." from={134} until={244} />
      </Scene>

      <Scene name="search">
        <Screen
          name="search"
          capture={search}
          from={0.2}
          rate={1.3}
          poses={[
            { at: 0.2, s: 1.0, fx: 720, fy: 450 },
            { at: 1.2, s: 1.45, fx: 720, fy: 330 },
            { at: 6.3, s: 1.45, fx: 720, fy: 330 },
            { at: 7.3, s: 1.0, fx: 720, fy: 450 },
            { at: 11.0, s: 1.0, fx: 720, fy: 450 },
            { at: 12.4, s: 1.4, fx: 920, fy: 700 },
            { at: 17.2, s: 1.4, fx: 920, fy: 700 }
          ]}
          callouts={[
            { from: 1.6, until: 6.2, x: 432, y: 92, w: 575, h: 413, label: '⌘K · People and episodes' },
            { from: 12.6, until: 14.2, x: 1074, y: 570, w: 346, h: 226, label: 'Persistent player · PiP' },
            { from: 14.3, until: 15.6, x: 858, y: 832, w: 84, h: 40, label: 'Video ↔ Audio' }
          ]}
        />
        <BottomFade />
        <TopScrim />
        <Title n="07" eyebrow="Search" text="Every episode and guest." sub="⌘K from anywhere. People and episodes, ranked." from={14} until={142} />
        <Title n="08" eyebrow="Persistent player" text="Playback never stops." sub="Browse the whole site. The player follows." from={156} until={282} />
        <Title n="09" eyebrow="Video or audio" text="Watch or listen. Your call." from={296} until={384} />
      </Scene>

      <Scene name="phone">
        <Screen
          name="phone"
          capture={phone}
          device="phone"
          from={0.4}
          rate={1.35}
          drift={0.04}
          poses={[
            { at: 0.4, s: 1.0, fx: 195, fy: 422, rx: 4, ry: -14 },
            { at: 9.0, s: 1.0, fx: 195, fy: 422, rx: 2, ry: 10 }
          ]}
        />
        <Title
          n="10"
          eyebrow="Responsive"
          text="Made for every screen."
          sub="Same site, same player, built for the thumb."
          from={12}
          until={202}
          align="left"
          size={80}
          style={{ left: 150, top: 400, width: 760 }}
        />
      </Scene>

      <Scene name="themes">
        <Themes />
      </Scene>

      <Scene name="agents">
        <Agents />
      </Scene>

      <Scene name="outro">
        <Outro />
      </Scene>
      <Bookends />
    </AbsoluteFill>
  );
};

export const SCENE_STARTS = starts;
export const SECONDS = DURATION / FPS;
