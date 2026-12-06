import { Easing, interpolate, OffthreadVideo, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, UI } from './ui';

export type Capture = {
  viewport: { width: number; height: number };
  duration: number;
  events: { t: number; type: string; x: number; y: number }[];
};

// A camera pose. fx/fy is the point of the page (in CSS pixels) that sits at
// the centre of the shot; s zooms; rx/ry/rz tilt the frame; dx/dy nudge it.
export type Pose = { at: number; s: number; fx: number; fy: number; rx?: number; ry?: number; rz?: number; dx?: number; dy?: number };

const ease = Easing.bezier(0.65, 0, 0.35, 1);

const poseAt = (poses: Pose[], t: number) => {
  const keys = ['s', 'fx', 'fy', 'rx', 'ry', 'rz', 'dx', 'dy'] as const;
  const out = {} as Record<(typeof keys)[number], number>;
  for (const key of keys) {
    out[key] = interpolate(
      t,
      poses.map((p) => p.at),
      poses.map((p) => p[key] ?? 0),
      { easing: ease, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
    );
  }
  return out;
};

const pointerAt = (events: Capture['events'], t: number) => {
  let last = events[0];
  for (const e of events) {
    if (e.t > t) break;
    last = e;
  }
  return last;
};

const Pointer = ({ capture, t, scale }: { capture: Capture; t: number; scale: number }) => {
  if (!capture.events.length || t < capture.events[0].t - 0.2) return null;
  const p = pointerAt(capture.events, t);
  const clicks = capture.events.filter((e) => e.type === 'click' && t >= e.t && t - e.t < 0.6);
  const size = 30 / Math.max(scale, 0.6);
  return (
    <>
      {clicks.map((c) => {
        const k = (t - c.t) / 0.6;
        return (
          <div
            key={c.t}
            style={{
              position: 'absolute',
              left: c.x,
              top: c.y,
              width: 90 * k + 10,
              height: 90 * k + 10,
              marginLeft: -(90 * k + 10) / 2,
              marginTop: -(90 * k + 10) / 2,
              borderRadius: '50%',
              border: `${4 * (1 - k) + 1}px solid ${C.iris}`,
              background: `oklch(59.6% 0.22 292 / ${0.25 * (1 - k)})`
            }}
          />
        );
      })}
      <svg
        viewBox="0 0 24 24"
        style={{
          position: 'absolute',
          left: p.x - size * 0.18,
          top: p.y - size * 0.1,
          width: size,
          height: size,
          filter: 'drop-shadow(0 3px 6px oklch(0% 0 0 / 0.45))',
          transform: `scale(${clicks.length ? 0.85 : 1})`
        }}
      >
        <path d="M4 2 L4 20 L9 15.5 L12.5 22.5 L15.5 21 L12 14 L19 14 Z" fill="oklch(15% 0.02 280)" stroke="white" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    </>
  );
};

// One recorded clip in a browser or phone frame, filmed by a moving camera.
export const Screen = ({
  name,
  capture,
  from,
  rate = 1,
  poses,
  device = 'browser',
  url = 'whiskey.fm'
}: {
  name: string;
  capture: Capture;
  from: number;
  rate?: number;
  poses: Pose[];
  device?: 'browser' | 'phone';
  url?: string;
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = from + (frame / fps) * rate;
  const { width: w, height: h } = capture.viewport;
  const bar = device === 'browser' ? 44 : 0;
  const fit = device === 'browser' ? 1500 / w : 820 / h;
  const pose = poseAt(poses, t);
  const s = pose.s * fit;
  const tx = -(pose.fx - w / 2) * s + (pose.dx ?? 0);
  const ty = -(pose.fy + bar - (h + bar) / 2) * s + (pose.dy ?? 0);
  const radius = device === 'browser' ? 18 : 54;
  return (
    <div style={{ position: 'absolute', inset: 0, perspective: 2600, perspectiveOrigin: '50% 45%' }}>
      <div
        style={{
          position: 'absolute',
          left: width / 2 - w / 2,
          top: height / 2 - (h + bar) / 2,
          width: w,
          height: h + bar,
          transform: `translate(${tx}px, ${ty}px) rotateX(${pose.rx}deg) rotateY(${pose.ry}deg) rotateZ(${pose.rz}deg) scale(${s})`,
          transformStyle: 'preserve-3d',
          borderRadius: radius,
          overflow: 'hidden',
          background: 'white',
          boxShadow: `0 0 0 ${device === 'phone' ? 12 : 1}px oklch(22% 0.02 280), 0 60px 140px -30px oklch(0% 0 0 / 0.8), 0 0 120px -20px oklch(59.6% 0.22 292 / 0.35)`
        }}
      >
        {device === 'browser' && (
          <div
            style={{
              height: bar,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '0 16px',
              background: 'oklch(95% 0.008 280)',
              borderBottom: '1px solid oklch(88% 0.01 280)'
            }}
          >
            {['oklch(70% 0.19 25)', 'oklch(82% 0.16 85)', 'oklch(74% 0.17 145)'].map((c) => (
              <span key={c} style={{ width: 12, height: 12, borderRadius: 6, background: c }} />
            ))}
            <span
              style={{
                margin: '0 auto',
                padding: '5px 90px',
                borderRadius: 8,
                background: 'oklch(99% 0.003 280)',
                fontFamily: UI,
                fontSize: 14,
                color: 'oklch(45% 0.02 280)'
              }}
            >
              {url}
            </span>
          </div>
        )}
        <div style={{ position: 'relative', width: w, height: h }}>
          <OffthreadVideo
            src={staticFile(`captures/${name}.mp4`)}
            startFrom={Math.round(from * fps)}
            playbackRate={rate}
            muted
            style={{ width: w, height: h, display: 'block' }}
          />
          <Pointer capture={capture} t={t} scale={s} />
        </div>
      </div>
    </div>
  );
};
