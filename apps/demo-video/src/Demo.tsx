import type { ReactNode } from 'react';
import { AbsoluteFill, interpolate, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig, OffthreadVideo } from 'remotion';
import agents from '../public/captures/agents.json';
import episode from '../public/captures/episode.json';
import home from '../public/captures/home.json';
import phone from '../public/captures/phone.json';
import search from '../public/captures/search.json';
import { Screen } from './Screen';
import { Backdrop, C, Caption, clamp, DISPLAY, Kinetic, UI, useFonts } from './ui';

const FPS = 30;
const OVERLAP = 12;

// Each scene's length in frames, in order. Scenes overlap by OVERLAP for the
// whip between them.
const SCENES = {
  intro: 96,
  home: 300,
  episode: 290,
  live: 250,
  search: 390,
  phone: 210,
  themes: 230,
  agents: 200,
  outro: 180
};

const starts = Object.entries(SCENES).reduce<Record<string, number>>((acc, [key, len], i, all) => {
  acc[key] = i === 0 ? 0 : acc[all[i - 1][0]] + all[i - 1][1] - OVERLAP;
  return acc;
}, {});
export const DURATION = Object.values(SCENES).reduce((a, b) => a + b, 0) - OVERLAP * (Object.keys(SCENES).length - 1);

// A whip in and out: the scene swings in from the right with motion blur and
// leaves to the left.
const Whip = ({ len, children }: { len: number; children: ReactNode }) => {
  const frame = useCurrentFrame();
  const enter = interpolate(frame, [0, OVERLAP], [1, 0], clamp);
  const exit = interpolate(frame, [len - OVERLAP, len], [0, 1], clamp);
  const k = enter - exit;
  return (
    <AbsoluteFill
      style={{
        transform: `translateX(${k * 900}px) rotateZ(${k * 4}deg) scale(${1 - Math.abs(k) * 0.12})`,
        filter: `blur(${Math.abs(k) * 28}px)`,
        opacity: 1 - Math.abs(k) * 0.6
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

const Scene = ({ name, children }: { name: keyof typeof SCENES; children: ReactNode }) => (
  <Sequence from={starts[name]} durationInFrames={SCENES[name]} name={name}>
    <Whip len={SCENES[name]}>{children}</Whip>
  </Sequence>
);

const Intro = () => {
  const frame = useCurrentFrame();
  const zoom = interpolate(frame, [0, 96], [1, 1.08]);
  return (
    <AbsoluteFill style={{ justifyContent: 'center', padding: '0 160px', transform: `scale(${zoom})` }}>
      <Kinetic text="Podcast websites" size={190} from={4} />
      <Kinetic text="deserve better." size={190} from={14} accent={['better']} />
    </AbsoluteFill>
  );
};

const Themes = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const looks = ['theme-mint', 'theme-dark', 'theme-amber'];
  return (
    <AbsoluteFill style={{ perspective: 2400 }}>
      {looks.map((look, i) => {
        const s = spring({ frame: frame - 8 - i * 10, fps, config: { damping: 18, stiffness: 90 } });
        const spread = interpolate(frame, [40, 200], [0, 1], clamp);
        const x = (i - 1) * (380 + spread * 220);
        const ry = (i - 1) * -26 * (1 - spread * 0.3) + interpolate(frame, [0, 230], [8, -8]);
        return (
          <div
            key={look}
            style={{
              position: 'absolute',
              left: 960 - 520,
              top: 210,
              width: 1040,
              height: 650,
              borderRadius: 18,
              overflow: 'hidden',
              transform: `translateX(${x}px) translateY(${(1 - s) * 500}px) translateZ(${i === 1 ? 120 : -80}px) rotateY(${ry}deg) rotateX(6deg)`,
              boxShadow: '0 50px 120px -30px oklch(0% 0 0 / 0.85)',
              zIndex: i === 1 ? 2 : 1
            }}
          >
            <OffthreadVideo src={staticFile(`captures/${look}.mp4`)} playbackRate={0.66} muted style={{ width: '100%', height: '100%' }} />
          </div>
        );
      })}
      <Caption from={20} until={222}>
        Your brand, your colors.
      </Caption>
    </AbsoluteFill>
  );
};

const Agents = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const command = 'curl whiskey.fm/llms.txt';
  const typed = Math.floor(interpolate(frame, [10, 40], [0, command.length], clamp));
  const lines = agents.llms.filter((line: string) => line.trim()).slice(0, 12);
  const s = spring({ frame, fps, config: { damping: 18, stiffness: 100 } });
  const ry = interpolate(frame, [0, 200], [-18, 6]);
  return (
    <AbsoluteFill style={{ perspective: 2200 }}>
      <div
        style={{
          position: 'absolute',
          left: 780,
          top: 170,
          width: 1060,
          height: 700,
          borderRadius: 22,
          background: 'oklch(14% 0.025 280 / 0.94)',
          border: `1px solid ${C.line}`,
          boxShadow: '0 60px 140px -30px oklch(0% 0 0 / 0.9), 0 0 140px -30px oklch(77.5% 0.13 222 / 0.4)',
          transform: `rotateY(${ry}deg) rotateX(8deg) scale(${0.85 + 0.15 * s})`,
          padding: '34px 44px',
          fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace",
          fontSize: 23,
          lineHeight: 1.6,
          color: C.muted,
          overflow: 'hidden'
        }}
      >
        <div style={{ color: C.ink }}>
          <span style={{ color: C.aqua }}>$ </span>
          {command.slice(0, typed)}
          <span style={{ opacity: frame % 20 < 10 ? 1 : 0 }}>▍</span>
        </div>
        {lines.map((line: string, i: number) => {
          const at = 48 + i * 5;
          if (frame < at) return null;
          return (
            <div
              key={i}
              style={{
                color: line.startsWith('#') ? C.irisLight : line.startsWith('>') ? C.aqua : C.muted,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                opacity: interpolate(frame, [at, at + 6], [0, 1], clamp)
              }}
            >
              {line}
            </div>
          );
        })}
      </div>
      <div style={{ position: 'absolute', left: 96, top: 220, width: 600 }}>
        <Kinetic text="AI assistants can read it." size={84} from={6} accent={['AI']} />
        <div
          style={{
            marginTop: 28,
            fontFamily: UI,
            fontSize: 30,
            lineHeight: 1.35,
            color: C.muted,
            opacity: interpolate(frame, [30, 45], [0, 1], clamp)
          }}
        >
          Every page has a markdown twin, plus llms.txt and a JSON API.
        </div>
      </div>
    </AbsoluteFill>
  );
};

const Outro = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - 50, fps, config: { damping: 14 } });
  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', gap: 30 }}>
      <Kinetic text="Starpod Studio" size={210} from={4} align="center" accent={['Studio']} />
      <Kinetic text="We build it. You own it." size={84} from={22} align="center" color={C.muted} stretch={90} />
      <div
        style={{
          marginTop: 30,
          padding: '20px 44px',
          borderRadius: 999,
          fontFamily: UI,
          fontWeight: 600,
          fontSize: 40,
          color: 'oklch(16% 0.03 270)',
          background: `linear-gradient(100deg, ${C.irisLight}, ${C.aqua})`,
          transform: `scale(${s})`,
          boxShadow: '0 20px 60px -10px oklch(77.5% 0.13 222 / 0.5)'
        }}
      >
        starpod.dev
      </div>
    </AbsoluteFill>
  );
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
            { at: 0.2, s: 0.78, fx: 720, fy: 450, rx: 16, ry: -24, rz: 3 },
            { at: 2.4, s: 1.45, fx: 980, fy: 300, rx: 6, ry: -10, rz: 1 },
            { at: 4.6, s: 1.0, fx: 760, fy: 470, rx: 10, ry: 14, rz: -2 },
            { at: 8.2, s: 1.55, fx: 800, fy: 560, rx: 4, ry: 8 },
            { at: 10.6, s: 2.1, fx: 740, fy: 150, rx: 0, ry: -6 },
            { at: 13.2, s: 1.15, fx: 860, fy: 470, rx: 10, ry: -14, rz: 1 }
          ]}
        />
        <Caption from={14} until={140}>
          Your feed in. A whole site out.
        </Caption>
        <Caption from={160} until={292}>
          Every episode, one search away.
        </Caption>
      </Scene>

      <Scene name="episode">
        <Screen
          name="episode"
          capture={episode}
          from={1.2}
          rate={1.05}
          poses={[
            { at: 1.2, s: 0.85, fx: 720, fy: 450, rx: 12, ry: 22, rz: -2 },
            { at: 2.5, s: 1.7, fx: 420, fy: 300, rx: 4, ry: 8 },
            { at: 4.6, s: 1.05, fx: 720, fy: 450, rx: 10, ry: -12, rz: 1 },
            { at: 7.0, s: 2.2, fx: 420, fy: 700, rx: 2, ry: -4 },
            { at: 8.8, s: 2.0, fx: 420, fy: 700, rx: 2, ry: -4 },
            { at: 10.4, s: 1.0, fx: 720, fy: 430, rx: 8, ry: 14 }
          ]}
        />
        <Caption from={14} until={130}>
          Episodes you can watch.
        </Caption>
        <Caption from={150} until={282}>
          Click any line. Jump right there.
        </Caption>
      </Scene>

      <Scene name="live">
        <Screen
          name="episode"
          capture={episode}
          from={10.4}
          rate={1.6}
          poses={[
            { at: 10.4, s: 1.0, fx: 720, fy: 430, rx: 8, ry: 14 },
            { at: 13.0, s: 1.75, fx: 1080, fy: 330, rx: 4, ry: -14, rz: 1 },
            { at: 15.6, s: 1.75, fx: 1080, fy: 330, rx: 4, ry: -6 },
            { at: 17.0, s: 1.05, fx: 760, fy: 420, rx: 12, ry: 18, rz: -2 },
            { at: 21.0, s: 1.1, fx: 760, fy: 420, rx: 6, ry: -16, rz: 1 },
            { at: 24.4, s: 1.3, fx: 800, fy: 300, rx: 4, ry: -6 }
          ]}
        />
        <Caption from={12} until={110}>
          The transcript plays along.
        </Caption>
        <Caption from={128} until={242}>
          Watch it. Or read it.
        </Caption>
      </Scene>

      <Scene name="search">
        <Screen
          name="search"
          capture={search}
          from={0.2}
          rate={1.3}
          poses={[
            { at: 0.2, s: 0.9, fx: 720, fy: 450, rx: 14, ry: -20, rz: 2 },
            { at: 1.6, s: 1.8, fx: 720, fy: 180, rx: 4, ry: -6 },
            { at: 5.6, s: 1.8, fx: 720, fy: 200, rx: 4, ry: 4 },
            { at: 7.4, s: 1.0, fx: 760, fy: 470, rx: 10, ry: 16, rz: -1 },
            { at: 9.4, s: 1.7, fx: 1180, fy: 640, rx: 4, ry: 10 },
            { at: 11.6, s: 1.05, fx: 720, fy: 460, rx: 10, ry: -14, rz: 1 },
            { at: 14.4, s: 2.1, fx: 900, fy: 830, rx: 6, ry: -4 },
            { at: 17.2, s: 2.1, fx: 900, fy: 830, rx: 6, ry: 4 }
          ]}
        />
        <Caption from={14} until={140}>
          Search every episode and guest.
        </Caption>
        <Caption from={156} until={280}>
          The player keeps playing.
        </Caption>
        <Caption from={296} until={382}>
          Video or audio. Your call.
        </Caption>
      </Scene>

      <Scene name="phone">
        <Screen
          name="phone"
          capture={phone}
          device="phone"
          from={0.4}
          rate={1.35}
          poses={[
            { at: 0.4, s: 0.95, fx: 195, fy: 422, rx: 14, ry: 34, rz: -6, dx: 260 },
            { at: 3.0, s: 1.15, fx: 195, fy: 330, rx: 6, ry: 12, rz: -2, dx: 300 },
            { at: 6.0, s: 1.05, fx: 195, fy: 422, rx: 8, ry: -22, rz: 4, dx: 320 },
            { at: 9.0, s: 1.0, fx: 195, fy: 422, rx: 10, ry: -30, rz: 5, dx: 320 }
          ]}
        />
        <div style={{ position: 'absolute', left: 140, top: 330, width: 820 }}>
          <Kinetic text="Made for every screen." size={130} from={10} accent={['every']} />
        </div>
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
    </AbsoluteFill>
  );
};

export const SCENE_STARTS = starts;
export const SECONDS = DURATION / FPS;
