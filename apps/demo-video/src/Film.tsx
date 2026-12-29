// The launch film. Cuts sit on a 120 beats a minute grid, which
// sound/score.mjs plays to: a beat is half a second.
import type { ReactNode } from 'react';
import { AbsoluteFill, Img, interpolate, Sequence, staticFile, useVideoConfig } from 'remotion';

import { Shot, Sheet, type Pose } from './camera';
import { clips } from './clips';
import { C, Caption, clamp, Dark, glide, settle, Star, useFonts, useScreenSeconds, useSeconds, Words, WORDMARK } from './look';
import { SECONDS } from './length';
import { SITE } from './site';

const PAGE = { width: 1440, height: 900 };

/** Studio's colors, wiped from one to the next. */
const LOOKS = ['iris', 'coral', 'mint', 'rose'];
function Themes() {
  const t = useSeconds();
  return (
    <Sheet
      {...PAGE}
      poses={[
        { t: 0, x: 720, y: 450, s: 1.1, rx: 6, ry: -9, rz: 0.8, dx: 120, dy: -112 },
        { t: 4, x: 720, y: 450, s: 1.01, rx: 3.5, ry: -4, rz: 0.2, dx: 80, dy: -108 }
      ]}
      lens={{ light: 2600 }}
    >
      {LOOKS.map((look, i) => {
        const at = 0.1 + i * 1;
        const k = i === 0 ? 1 : interpolate(t, [at - 0.1, at + 0.5], [0, 1], { ...clamp, easing: glide });
        if (k === 0) return null;
        const edge = k * 150 - 20;
        return (
          <div key={look} style={{ position: 'absolute', inset: 0 }}>
            <Img
              src={staticFile(`captures/themes/${look}.jpg`)}
              style={{ position: 'absolute', ...PAGE, clipPath: `polygon(0 0, ${edge + 15}% 0, ${edge - 15}% 100%, 0 100%)` }}
            />
            {k < 1 && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: `linear-gradient(102deg, transparent ${edge - 9}%, oklch(100% 0 0 / 0.85) ${edge}%, transparent ${edge + 1}%)`,
                  mixBlendMode: 'soft-light'
                }}
              />
            )}
          </div>
        );
      })}
    </Sheet>
  );
}

/** Our own pages side by side, as the camera draws back. */
const WALL: { image: string; name?: keyof typeof clips; at?: number }[] = [
  { image: '', name: 'people', at: 1.2 },
  { image: '', name: 'home', at: 2.7 },
  { image: 'themes/coral' },
  { image: '', name: 'chapters', at: 2 },
  { image: 'themes/mint' },
  { image: '', name: 'search', at: 3 },
  { image: '', name: 'play', at: 9 },
  { image: '', name: 'filter', at: 3.1 },
  { image: 'themes/iris' },
  { image: '', name: 'dock', at: 5.4 },
  { image: 'themes/rose' },
  { image: '', name: 'listen', at: 3 }
];
function Wall() {
  const GAP = 70;
  const columns = 4;
  const t = useSeconds();
  const screen = useScreenSeconds();
  const width = columns * PAGE.width + (columns - 1) * GAP;
  const height = 3 * PAGE.height + 2 * GAP;
  // Starts on the page in the second row, third column, the film's own.
  const x = 2 * (PAGE.width + GAP) + 640;
  const y = PAGE.height + GAP + 420;
  return (
    <Sheet
      width={width}
      height={height}
      radius={0}
      poses={[
        { t: 0, x, y, s: 1.1, rx: 3, ry: -4 },
        { t: 3.4, x: width / 2, y: height / 2 + 40, s: 0.36, rx: 16, ry: -3, rz: -5 }
      ]}
      lens={{ light: 5600 }}
    >
      {WALL.map(({ image, name, at = 0 }, i) => {
        const column = i % columns;
        const row = Math.floor(i / columns);
        // Neighboring columns slide past each other.
        const slide = (column % 2 ? 1 : -1) * interpolate(t, [0, 3.4], [90, -60], { ...clamp, easing: glide });
        const times = name && clips[name].recording.times;
        const index = times ? times.findLastIndex((time) => time <= at + (name === 'play' ? screen : screen * 0.6)) : 0;
        return (
          <Img
            key={i}
            src={staticFile(`captures/${name ? `${name}/${index}` : image}.jpg`)}
            style={{
              position: 'absolute',
              left: column * (PAGE.width + GAP),
              top: row * (PAGE.height + GAP) + slide,
              ...PAGE,
              borderRadius: 26
            }}
          />
        );
      })}
    </Sheet>
  );
}

const PHONE = { width: 390, height: 844 };
/** Laid out larger and shrunk to fit, to stay sharp when it turns, as a `Sheet` is. */
const PHONE_DENSITY = 1.5;
export function Phone() {
  const t = useSeconds();
  const screen = useScreenSeconds();
  const { width, height } = useVideoConfig();
  const turn = interpolate(t, [0, 3], [-22, -8], { ...clamp, easing: glide });
  const s = interpolate(t, [0, 3], [1.36, 1.14], { ...clamp, easing: glide }) * (height > width ? 1.35 : 1);
  const times = clips.phone.recording.times;
  const index = times.findLastIndex((time) => time <= 0.5 + screen * 1.5);
  // The body is a stack of slices, so it has a side when it turns.
  const slices = 14;
  return (
    <Dark glow={1}>
      <AbsoluteFill style={{ perspective: 1900, justifyContent: 'center', alignItems: 'center' }}>
        <div
          style={{
            ...PHONE,
            position: 'relative',
            zoom: PHONE_DENSITY,
            flexShrink: 0,
            transformStyle: 'preserve-3d',
            transform: `translate(${(width > height ? 300 : 0) / PHONE_DENSITY}px, ${interpolate(t, [0, 3], [60, 0], { ...clamp, easing: glide }) / PHONE_DENSITY}px) rotateX(4deg) rotateY(${turn}deg) rotateZ(${turn * -0.08}deg) scale3d(${s / PHONE_DENSITY}, ${s / PHONE_DENSITY}, ${1 / PHONE_DENSITY})`
          }}
        >
          {Array.from({ length: slices }, (_, i) => (
            <div
              key={i}
              style={{
                position: 'absolute',
                inset: -11,
                borderRadius: 66,
                background: i === 0 || i === slices - 1 ? 'oklch(16% 0.01 280)' : 'oklch(46% 0.012 280)',
                transform: `translateZ(${(i - slices) * 2.2}px)`
              }}
            />
          ))}
          <div style={{ position: 'absolute', inset: -3, borderRadius: 58, background: 'oklch(3% 0 0)' }} />
          <div style={{ position: 'absolute', inset: 0, borderRadius: 55, overflow: 'hidden', transform: 'translateZ(1px)' }}>
            <Img src={staticFile(`captures/phone/${index}.jpg`)} style={PHONE} />
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: `linear-gradient(112deg, transparent ${30 - turn * 1.6}%, oklch(100% 0 0 / 0.13) ${42 - turn * 1.6}%, transparent ${43 - turn * 1.6}%)`
              }}
            />
          </div>
        </div>
      </AbsoluteFill>
    </Dark>
  );
}

function Statement({ children }: { children: ReactNode }) {
  const t = useSeconds();
  return (
    <Dark glow={0.8}>
      <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', textAlign: 'center', padding: '0 70px', transform: `scale(${1 + t * 0.014})` }}>{children}</AbsoluteFill>
    </Dark>
  );
}

function End() {
  const t = useSeconds();
  const { width, height } = useVideoConfig();
  const tall = height > width;
  const star = interpolate(t, [0, 0.9], [0, 1], { ...clamp, easing: settle });
  const name = interpolate(t, [0.18, 1], [0, 1], { ...clamp, easing: settle });
  return (
    <Statement>
      <div style={{ display: 'flex', alignItems: 'center', gap: 30, marginBottom: 44 }}>
        <Star size={tall ? 110 : 152} style={{ transform: `rotate(${(1 - star) * -180}deg) scale(${star})` }} />
        <div
          style={{
            fontFamily: WORDMARK,
            fontWeight: 620,
            fontSize: tall ? 136 : 192,
            letterSpacing: '-0.045em',
            lineHeight: 1,
            color: C.ink,
            clipPath: `inset(-20% ${(1 - name) * 100}% -20% -5%)`,
            transform: `translateX(${(1 - name) * -40}px)`
          }}
        >
          Starpod
        </div>
      </div>
      <Words text={SITE} from={1} size={72} color={C.aqua} />
      <Words text="Open source. Or hosted for $19 a month." from={1.5} size={46} color={C.muted} style={{ marginTop: 22 }} />
    </Statement>
  );
}

type Scene = { from: number; caption?: string; captionFrom?: number; show: ReactNode };

const still = (pose: Omit<Pose, 't'>, by: Partial<Pose>, seconds: number): Pose[] => [
  { t: 0, ...pose },
  { t: seconds, ...pose, ...by }
];

// Each shot runs until the next begins. The page always leans the same way, by
// a few degrees, and straightens as a shot settles.
const SHOTS: Scene[] = [
  // The play button fills, a click, and the episode comes alive.
  {
    from: 0,
    show: (
      <Shot
        clip={clips.play}
        pace={[[0, 0.25], [1.5, 1.5], [5, 5]]}
        poses={[
          { t: 0, x: 400, y: 268, s: 5, rx: 7, ry: -11, rz: 1 },
          { t: 1.5, x: 394, y: 264, s: 4.6, rx: 6, ry: -9.5, rz: 0.8 },
          { t: 3.6, x: 590, y: 232, s: 1.95, rx: 2, ry: -3.5 }
        ]}
        lens={{ sharp: 340, blur: 6, light: 1150 }}
      />
    )
  },
  // The transcript, along the words as they are said.
  {
    from: 3.5,
    show: (
      <Shot
        clip={clips.play}
        pace={[[0, 3.5], [3, 6.5]]}
        pointer={false}
        poses={[
          { t: 0, x: 1080, y: 372, s: 3.7, rx: 9, ry: -11, rz: 1.5 },
          { t: 2.5, x: 1170, y: 420, s: 3.4, rx: 7, ry: -8, rz: 1 }
        ]}
        lens={{ sharp: 230, blur: 8, light: 640 }}
      />
    )
  },
  // Further back, for the line passing to the other host.
  {
    from: 6,
    show: (
      <Shot
        clip={clips.play}
        pace={[[0, 6], [4, 10]]}
        pointer={false}
        poses={[
          { t: 0, x: 1090, y: 392, s: 2.45, rx: 6, ry: -7, rz: 0.6 },
          { t: 4, x: 1100, y: 400, s: 2.15, rx: 3, ry: -3 }
        ]}
        lens={{ sharp: 320, blur: 6, light: 860 }}
      />
    )
  },
  {
    from: 10,
    show: (
      <Statement>
        <Words text="This is a podcast website." from={0} until={2} size={176} />
      </Statement>
    )
  },
  // Studio: a name typed in, the show found, its site made.
  {
    from: 12,
    caption: 'Type your show’s name.',
    show: (
      <Shot
        clip={clips.studio}
        pace={[[0, 0.3], [1.9, 1.75], [2.5, 2.4], [3, 2.75]]}
        poses={[
          { t: 0, x: 580, y: 312, s: 3.2, rx: 7, ry: -9, rz: 1, dy: -60 },
          { t: 1.5, x: 630, y: 322, s: 2.85, rx: 5.5, ry: -7, rz: 0.7, dy: -60 },
          { t: 3, x: 710, y: 355, s: 2.4, rx: 4, ry: -4.5, rz: 0.3, dy: -78 }
        ]}
        lens={{ sharp: 380, blur: 6, light: 900 }}
      />
    )
  },
  {
    from: 15,
    caption: 'Get this.',
    captionFrom: 1.9,
    show: (
      <Shot
        clip={clips.studio}
        pace={[[0, 3.83], [1.3, 5.12], [2.2, 6.01], [3, 6.11]]}
        poses={[
          { t: 0, x: 625, y: 218, s: 2.65, rx: 5, ry: -7, rz: 0.5 },
          { t: 1.3, x: 645, y: 240, s: 2.5, rx: 4.5, ry: -5.5, rz: 0.4 },
          { t: 2.4, x: 716, y: 420, s: 2.3, rx: 4, ry: -4, rz: 0.2, dy: -108 },
          { t: 3, x: 720, y: 430, s: 2.27, rx: 4, ry: -3.5, rz: 0.2, dy: -110 }
        ]}
        lens={{ sharp: 420, blur: 5, light: 900 }}
      />
    )
  },
  // The drop: low over the whole archive.
  {
    from: 18,
    caption: 'Every episode, from your feed.',
    show: (
      <Shot
        clip={clips.home}
        pace={[[0, 0.8], [3, 3.7]]}
        pointer={false}
        poses={[
          { t: 0, x: 820, y: 420, s: 1.22, rx: 24, rz: -4 },
          { t: 3, x: 850, y: 500, s: 1.5, rx: 28, rz: -7 }
        ]}
        lens={{ sharp: 620, blur: 6, light: 1500 }}
      />
    )
  },
  {
    from: 21,
    caption: 'Find any of them.',
    show: (
      <Shot
        clip={clips.filter}
        pace={[[0, 0.92], [2.2, 2.75], [3, 3.3]]}
        poses={[
          { t: 0, x: 640, y: 130, s: 2.4, rx: 5, ry: -7, rz: 0.5 },
          { t: 0.9, x: 760, y: 320, s: 1.55, rx: 4, ry: -5, rz: 0.3 },
          { t: 3, x: 800, y: 420, s: 1.36, rx: 2.5, ry: -2.5 }
        ]}
        lens={{ sharp: 700, blur: 5, light: 1500 }}
      />
    )
  },
  // Search what was said, and land on the moment.
  {
    from: 24,
    caption: 'Search every word said.',
    show: (
      <Shot
        clip={clips.search}
        pace={[[0, 0.4], [0.5, 1.1], [1.6, 2.1], [2.4, 2.8], [3.2, 4.02], [4, 4.12]]}
        poses={[
          { t: 0, x: 720, y: 330, s: 1.3, rx: 3, ry: -4 },
          { t: 1, x: 620, y: 155, s: 2.7, rx: 5.5, ry: -6.5, rz: 0.5, dy: -90 },
          { t: 1.9, x: 640, y: 175, s: 2.65, rx: 5.5, ry: -6, rz: 0.5, dy: -88 },
          { t: 3.1, x: 698, y: 312, s: 2.45, rx: 4.5, ry: -4.5, rz: 0.3, dy: -62 },
          { t: 4, x: 704, y: 315, s: 2.5, rx: 4, ry: -4, rz: 0.3, dy: -60 }
        ]}
        lens={{ sharp: 380, blur: 6, light: 900 }}
      />
    )
  },
  {
    from: 28,
    caption: 'Land on the moment.',
    captionFrom: 0.3,
    show: (
      <Shot
        clip={clips.search}
        pace={[[0, 7.75], [4, 11.75]]}
        pointer={false}
        poses={[
          { t: 0, x: 620, y: 210, s: 2.4, rx: 5, ry: -8, rz: 0.6 },
          { t: 2.2, x: 850, y: 300, s: 1.6, rx: 3, ry: -4, rz: 0.2 },
          { t: 4, x: 875, y: 310, s: 1.54, rx: 2, ry: -2.5 }
        ]}
        lens={{ sharp: 680, blur: 5, light: 1300 }}
      />
    )
  },
  // The picture flies to the corner and stays, whatever page comes next.
  {
    from: 32,
    caption: 'Playback never stops.',
    captionFrom: 1.6,
    show: (
      <Shot
        clip={clips.dock}
        pace={[[0, 0.95], [0.5, 1.4], [0.65, 1.47], [1.75, 1.9], [2.6, 3.2], [5, 6.4]]}
        poses={[
          { t: 0, x: 580, y: 300, s: 1.58, rx: 4, ry: -6, rz: 0.4 },
          { t: 0.6, x: 700, y: 430, s: 1.2, rx: 4, ry: -5, rz: 0.3 },
          { t: 1.5, x: 800, y: 475, s: 1.24, rx: 4, ry: -5, rz: 0.3 },
          { t: 2.5, x: 1040, y: 610, s: 1.75, rx: 5, ry: -7, rz: 0.6 },
          { t: 4.4, x: 800, y: 460, s: 1.24, rx: 3, ry: -3, rz: 0.1 },
          { t: 5, x: 796, y: 456, s: 1.23, rx: 3, ry: -2.7, rz: 0.1 }
        ]}
        lens={{ sharp: 700, blur: 5, light: 1500 }}
      />
    )
  },
  {
    from: 37,
    caption: 'Jump by chapter.',
    captionFrom: 0.05,
    show: (
      <Shot
        clip={clips.chapters}
        pace={[[0, 0.72], [2, 2.72]]}
        poses={still({ x: 580, y: 180, s: 2.2, rx: 5.5, ry: -7, rz: 0.6 }, { x: 605, s: 2.05, ry: -4.5 }, 2)}
        lens={{ sharp: 360, blur: 6, light: 900 }}
      />
    )
  },
  {
    from: 39,
    caption: 'A page for every guest.',
    captionFrom: 0.05,
    show: (
      <Shot
        clip={clips.people}
        pace={[[0, 0.35], [0.85, 1.72], [1.3, 2.2], [2, 2.9]]}
        poses={[
          { t: 0, x: 860, y: 420, s: 1.65, rx: 9, ry: -7, rz: 1 },
          { t: 0.9, x: 840, y: 380, s: 1.58, rx: 7, ry: -6, rz: 0.8 },
          { t: 2, x: 700, y: 210, s: 1.72, rx: 4, ry: -4, rz: 0.4 }
        ]}
        lens={{ sharp: 700, blur: 5, light: 1500 }}
      />
    )
  },
  {
    from: 41,
    caption: 'Watch, or just listen.',
    captionFrom: 0.05,
    show: (
      <Shot
        clip={clips.listen}
        pace={[[0, 0.6], [2, 2.6]]}
        poses={still({ x: 600, y: 390, s: 1.7, rx: 5, ry: -6, rz: 0.4 }, { y: 340, s: 1.62, ry: -3.5, rz: 0.1 }, 2)}
        lens={{ sharp: 580, blur: 5, light: 1200 }}
      />
    )
  },
  { from: 43, caption: 'Your colors.', show: <Themes /> },
  { from: 47, caption: 'Every screen.', show: <Phone /> },
  { from: 50, show: <Wall /> },
  {
    from: 53,
    show: (
      <Statement>
        <Words text="A website as good as your podcast." from={0} until={2.5} size={122} />
      </Statement>
    )
  },
  { from: 55.5, show: <End /> }
];

export const Film = () => {
  useFonts();
  const { fps } = useVideoConfig();
  const t = useSeconds();
  return (
    <AbsoluteFill style={{ background: C.black }}>
      {SHOTS.map(({ from, caption, captionFrom, show }, i) => {
        const until = SHOTS[i + 1]?.from ?? SECONDS;
        return (
          <Sequence key={from} from={Math.round(from * fps)} durationInFrames={Math.round((until - from) * fps)}>
            {show}
            {caption && <Caption text={caption} from={captionFrom} />}
          </Sequence>
        );
      })}
      <AbsoluteFill
        style={{
          background: C.black,
          opacity: interpolate(t, [SECONDS - 0.8, SECONDS - 0.1], [0, 1], clamp)
        }}
      />
    </AbsoluteFill>
  );
};
