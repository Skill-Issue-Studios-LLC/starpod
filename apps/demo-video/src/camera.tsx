// A page as a sheet of glass in a dark room, and a camera that moves over it.
import type { ReactNode } from 'react';
import { AbsoluteFill, Img, interpolate, staticFile, useVideoConfig } from 'remotion';

import { C, clamp, settle, useScreenSeconds, useSeconds } from './look';

/** What capture/recorder.mjs writes beside a clip's frames. */
export type Recording = {
  viewport: { width: number; height: number };
  duration: number;
  /** When each frame was drawn, in the page's seconds. */
  times: number[];
  events: { t: number; type: string; x: number; y: number }[];
};

export type Clip = { name: string; recording: Recording };

/**
 * Where the camera is at `t` seconds into the shot. `x`, `y` is the point of
 * the page at the center of the frame, `s` how close, `rx`, `ry`, `rz` how the
 * page leans, and `dx`, `dy` moves that point off center, in frame pixels.
 */
export type Pose = { t: number; x: number; y: number; s: number; rx?: number; ry?: number; rz?: number; dx?: number; dy?: number };

const AXES = ['x', 'y', 's', 'rx', 'ry', 'rz', 'dx', 'dy'] as const;

/**
 * One smooth curve through every value: it slows for each without stopping,
 * and never swings past one (a monotone cubic).
 */
function through(times: number[], values: number[], t: number) {
  const last = times.length - 1;
  if (last === 0 || t <= times[0]) return values[0];
  if (t >= times[last]) return values[last];
  const slope = (i: number) => (values[i + 1] - values[i]) / (times[i + 1] - times[i]);
  const speed = (i: number) => {
    // A shot is already moving when it cuts in, and still moving when it cuts out.
    if (i === 0) return slope(0) * 0.5;
    if (i === last) return slope(last - 1) * 0.5;
    const [before, after] = [slope(i - 1), slope(i)];
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  };
  const i = times.findLastIndex((time) => time <= t);
  const span = times[i + 1] - times[i];
  const k = (t - times[i]) / span;
  return (
    values[i] * (1 + 2 * k) * (1 - k) ** 2 +
    speed(i) * span * k * (1 - k) ** 2 +
    values[i + 1] * k * k * (3 - 2 * k) +
    speed(i + 1) * span * k * k * (k - 1)
  );
}

function poseAt(poses: Pose[], t: number) {
  const at = {} as Record<(typeof AXES)[number], number>;
  const times = poses.map((pose) => pose.t);
  for (const axis of AXES) {
    const values = poses.map((pose) => pose[axis] ?? 0);
    // Distance is felt as a ratio, so zooms interpolate in logs.
    at[axis] = axis === 's' ? Math.exp(through(times, values.map(Math.log), t)) : through(times, values, t);
  }
  // The breath of a camera held by hand.
  at.rx += 0.3 * Math.sin(t * 0.7);
  at.ry += 0.45 * Math.sin(t * 0.9);
  at.dx += 5 * Math.sin(t * 0.6);
  at.dy += 4 * Math.sin(t * 0.8);
  return at;
}

/** Shot seconds to clip seconds, as pairs to run between: it cuts, slows and speeds a clip. */
export type Pace = [shot: number, clip: number][];
const paced = (pace: Pace, t: number) =>
  interpolate(t, pace.map(([shot]) => shot), pace.map(([, clip]) => clip), { extrapolateLeft: 'extend', extrapolateRight: 'extend' });

/** The last frame drawn by `t`. */
export function frameAt(times: number[], t: number) {
  let low = 0;
  let high = times.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (times[middle] <= t) low = middle;
    else high = middle - 1;
  }
  return low;
}

function pointerAt(events: Recording['events'], t: number) {
  const moves = events.filter(({ type }) => type === 'move' || type === 'click');
  const next = moves.findIndex((event) => event.t > t);
  if (next === -1) return moves.at(-1);
  if (next === 0) return moves[0];
  const [a, b] = [moves[next - 1], moves[next]];
  const k = (t - a.t) / Math.max(0.001, b.t - a.t);
  return { ...a, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

function Pointer({ recording, t, scale }: { recording: Recording; t: number; scale: number }) {
  const at = pointerAt(recording.events, t);
  if (!at) return null;
  const click = recording.events.findLast((event) => event.type === 'click' && event.t <= t && t - event.t < 0.6);
  const since = click ? t - click.t : 1;
  const press = interpolate(since, [0, 0.07, 0.24], [0.86, 0.82, 1], clamp);
  const ring = interpolate(since, [0, 0.6], [0, 1], { ...clamp, easing: settle });
  // The cursor grows with the page, but less.
  const size = (30 * scale ** 0.45) / scale;
  return (
    <>
      {click && (
        <div
          style={{
            position: 'absolute',
            left: click.x,
            top: click.y,
            width: size * 3.4 * ring,
            height: size * 3.4 * ring,
            transform: 'translate(-50%, -50%)',
            borderRadius: '50%',
            border: `${size * 0.05}px solid ${C.ink}`,
            opacity: 0.75 * (1 - ring)
          }}
        />
      )}
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        style={{
          position: 'absolute',
          left: at.x - size * 0.2,
          top: at.y - size * 0.12,
          transformOrigin: '20% 12%',
          transform: `scale(${press})`,
          filter: `drop-shadow(0 ${size * 0.08}px ${size * 0.12}px oklch(0% 0 0 / 0.55))`,
          overflow: 'visible'
        }}
      >
        <path d="M4.8 2.9 19.6 13l-6.9 1.2-3.9 6z" fill="oklch(100% 0 0)" stroke="oklch(12% 0.01 280)" strokeWidth="1.1" strokeLinejoin="round" />
      </svg>
    </>
  );
}

export type Lens = {
  /** How far from the focus the page stays sharp, in page pixels. */
  sharp?: number;
  /** How soft it goes beyond, in frame pixels. */
  blur?: number;
  /** How far the light reaches, in page pixels. The page is black beyond. */
  light?: number;
};

/**
 * Chrome draws a tilted layer at its laid out size and stretches the result, so
 * a page is laid out about as large as its shot shows it, and shrunk to fit.
 * Past this it is larger than its recording.
 */
const LARGEST = 2.25;

/** A picture `width` by `height`, leaning in the dark and seen through a lens. */
export function Sheet({
  width,
  height,
  poses,
  lens = {},
  radius = 14,
  children,
  over
}: {
  width: number;
  height: number;
  poses: Pose[];
  lens?: Lens;
  radius?: number;
  children: ReactNode;
  /** Drawn on the page, always sharp: the cursor. */
  over?: (scale: number) => ReactNode;
}) {
  const t = useSeconds();
  const frame = useVideoConfig();
  const pose = poseAt(poses, t);
  const fit = frame.height > frame.width ? 0.86 : 1;
  const scale = pose.s * fit;
  // One size for the whole shot: a change of it would show.
  const density = Math.min(LARGEST, Math.max(...poses.map(({ s }) => s)) * fit);
  const { sharp = 420, blur = 0, light = 1500 } = lens;
  const focus = `${pose.x}px ${pose.y}px`;
  const hidden = `radial-gradient(circle at ${focus}, transparent ${sharp * 0.55}px, black ${sharp * 1.7}px)`;
  const left = frame.width / 2 + pose.dx - pose.x;
  const top = frame.height / 2 + pose.dy - pose.y;
  return (
    <AbsoluteFill style={{ perspective: frame.width, perspectiveOrigin: '50% 50%', overflow: 'hidden' }}>
      <div
        style={{
          position: 'absolute',
          left: frame.width / 2 + pose.dx - pose.x * density,
          top: frame.height / 2 + pose.dy - pose.y * density,
          width: width * density,
          height: height * density,
          transformOrigin: `${pose.x * density}px ${pose.y * density}px`,
          transform: `rotateX(${pose.rx}deg) rotateY(${pose.ry}deg) rotateZ(${pose.rz}deg) scale(${scale / density})`
        }}
      >
        <div style={{ position: 'absolute', left: 0, top: 0, width, height, zoom: density }}>
        <div style={{ position: 'absolute', inset: 0, borderRadius: radius, overflow: 'hidden', background: C.black }}>
          {children}
          {blur > 0 && (
            <div style={{ position: 'absolute', inset: 0, filter: `blur(${blur / scale}px)`, maskImage: hidden }}>{children}</div>
          )}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: `radial-gradient(circle at ${focus}, transparent ${light * 0.5}px, ${C.black} ${light}px)`
            }}
          />
        </div>
        {/* A glint that crosses the glass as the camera moves. */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: radius,
            background: `linear-gradient(112deg, transparent ${t * 16 - 26}%, oklch(100% 0 0 / 0.075) ${t * 16 - 4}%, transparent ${t * 16 - 2}%)`
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: radius,
            boxShadow: `inset 0 0 0 ${1.2 / scale}px oklch(100% 0 0 / 0.16)`,
            maskImage: `radial-gradient(circle at ${focus}, black ${light * 0.4}px, transparent ${light}px)`
          }}
        />
        {over?.(scale)}
        </div>
      </div>
    </AbsoluteFill>
  );
}

/** One shot of a recording. */
export function Shot({
  clip: { name, recording },
  pace,
  pointer = true,
  radius,
  ...sheet
}: {
  clip: Clip;
  pace: Pace;
  pointer?: boolean;
  radius?: number;
  poses: Pose[];
  lens?: Lens;
}) {
  const t = paced(pace, useScreenSeconds());
  const { width, height } = recording.viewport;
  return (
    <Sheet
      width={width}
      height={height}
      radius={radius}
      over={pointer ? (scale) => <Pointer recording={recording} t={t} scale={scale} /> : undefined}
      {...sheet}
    >
      <Img src={staticFile(`captures/${name}/${frameAt(recording.times, t)}.jpg`)} style={{ position: 'absolute', width, height }} />
    </Sheet>
  );
}
