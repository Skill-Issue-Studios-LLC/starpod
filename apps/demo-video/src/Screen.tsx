import { Easing, interpolate, OffthreadVideo, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, clamp, MONO, outExpo, UI } from './ui';

export type Capture = {
  viewport: { width: number; height: number };
  duration: number;
  events: { t: number; type: string; x: number; y: number }[];
};

// A camera pose. fx/fy is the point of the page (in CSS pixels) held at the
// stage's center; s zooms; rx/ry/rz tilt the frame; dx/dy nudge it.
export type Pose = { at: number; s: number; fx: number; fy: number; rx?: number; ry?: number; rz?: number; dx?: number; dy?: number };

// A technical annotation: corner brackets around a region of the page (CSS
// pixels) and a mono label, shown between two capture times.
export type Callout = { from: number; until: number; x: number; y: number; w: number; h: number; label: string; side?: 'top' | 'bottom' };

const ease = Easing.bezier(0.7, 0, 0.25, 1);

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

// The pointer glides between logged positions instead of jumping.
const pointerAt = (events: Capture['events'], t: number) => {
  let i = 0;
  while (i < events.length - 1 && events[i + 1].t <= t) i++;
  const a = events[i];
  const b = events[i + 1];
  if (!b || t <= a.t) return a;
  const k = Math.min(1, (t - a.t) / Math.max(0.001, b.t - a.t));
  return { ...a, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
};

const Pointer = ({ capture, t, scale }: { capture: Capture; t: number; scale: number }) => {
  if (!capture.events.length || t < capture.events[0].t - 0.2) return null;
  const p = pointerAt(capture.events, t);
  const clicks = capture.events.filter((e) => e.type === 'click' && t >= e.t && t - e.t < 0.7);
  const size = 24 / Math.max(scale, 0.7);
  const press = clicks.some((c) => t - c.t < 0.15);
  return (
    <>
      {clicks.map((c) => {
        const k = outExpo((t - c.t) / 0.7);
        const r = (8 + 46 * k) / scale;
        return (
          <div
            key={c.t}
            style={{
              position: 'absolute',
              left: c.x - r,
              top: c.y - r,
              width: r * 2,
              height: r * 2,
              borderRadius: '50%',
              border: `${1.5 / scale}px solid ${C.iris}`,
              opacity: 1 - k
            }}
          />
        );
      })}
      <svg
        viewBox="0 0 24 24"
        style={{
          position: 'absolute',
          left: p.x - size * 0.2,
          top: p.y - size * 0.12,
          width: size,
          height: size,
          filter: 'drop-shadow(0 2px 4px oklch(0% 0 0 / 0.35))',
          transform: `scale(${press ? 0.88 : 1})`,
          transformOrigin: '20% 12%'
        }}
      >
        <path d="M5 2.5 L5 19 L9.3 15 L12.2 21.4 L14.9 20.2 L12.1 14 L18 14 Z" fill="oklch(12% 0.01 280)" stroke="white" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    </>
  );
};

const CalloutBox = ({ c, t, scale }: { c: Callout; t: number; scale: number }) => {
  if (t < c.from || t > c.until) return null;
  const k = interpolate(t, [c.from, c.from + 0.45], [0, 1], { ...clamp, easing: outExpo });
  const out = interpolate(t, [c.until - 0.3, c.until], [0, 1], clamp);
  const pad = 10 / scale;
  const arm = 16 / scale;
  const stroke = 1.5 / scale;
  const x = c.x - pad;
  const y = c.y - pad;
  const w = c.w + pad * 2;
  const h = c.h + pad * 2;
  const grow = 1.08 - 0.08 * k;
  const chars = Math.round(interpolate(t, [c.from + 0.15, c.from + 0.15 + c.label.length * 0.025], [0, c.label.length], clamp));
  const corner = (cx: number, cy: number, dx: number, dy: number) => `M${cx + dx * arm} ${cy} H${cx} V${cy + dy * arm}`;
  const above = (c.side ?? 'top') === 'top';
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, opacity: k * (1 - out) }}>
      <div style={{ position: 'absolute', inset: 0, borderRadius: 6 / scale, background: 'oklch(59.6% 0.22 292 / 0.06)', transform: `scale(${grow})` }} />
      <svg width={w} height={h} style={{ position: 'absolute', inset: 0, overflow: 'visible', transform: `scale(${grow})` }}>
        <path
          d={[corner(0, 0, 1, 1), corner(w, 0, -1, 1), corner(0, h, 1, -1), corner(w, h, -1, -1)].join(' ')}
          fill="none"
          stroke={C.iris}
          strokeWidth={stroke}
          strokeLinecap="round"
        />
      </svg>
      <div
        style={{
          position: 'absolute',
          left: 0,
          ...(above ? { bottom: '100%' } : { top: '100%' }),
          transform: `translateY(${above ? -8 / scale : 8 / scale}px) scale(${1 / scale})`,
          transformOrigin: above ? 'left bottom' : 'left top',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '7px 13px 7px 11px',
          borderRadius: 7,
          background: 'oklch(16% 0.015 280)',
          boxShadow: '0 8px 24px -8px oklch(0% 0 0 / 0.5), inset 0 0 0 1px oklch(100% 0 0 / 0.08)',
          fontFamily: MONO,
          fontWeight: 500,
          fontSize: 14,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          whiteSpace: 'nowrap',
          color: C.ink
        }}
      >
        <span style={{ width: 6, height: 6, borderRadius: 3, background: C.aqua, boxShadow: `0 0 10px ${C.aqua}` }} />
        {c.label.slice(0, chars)}
      </div>
    </div>
  );
};

// The stage: where the page's focus point sits in the frame.
export const STAGE = { browser: { cx: 960, cy: 712, width: 1280 }, phone: { cx: 1320, cy: 560, height: 820 } };

// One recorded clip in a browser or phone frame, filmed by a moving camera.
export const Screen = ({
  name,
  capture,
  from,
  rate = 1,
  poses,
  callouts = [],
  device = 'browser',
  url = 'whiskey.fm',
  drift = 0.025
}: {
  name: string;
  capture: Capture;
  from: number;
  rate?: number;
  poses: Pose[];
  callouts?: Callout[];
  device?: 'browser' | 'phone';
  url?: string;
  drift?: number;
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const t = from + (frame / fps) * rate;
  const { width: w, height: h } = capture.viewport;
  const bar = device === 'browser' ? 38 : 0;
  const fit = device === 'browser' ? STAGE.browser.width / w : STAGE.phone.height / h;
  const stage = device === 'browser' ? STAGE.browser : STAGE.phone;
  const pose = poseAt(poses, t);
  // A slow, constant push-in under every pose, so the camera never sits dead.
  const s = pose.s * fit * (1 + drift * (frame / durationInFrames));
  const tx = stage.cx - 960 - (pose.fx - w / 2) * s + (pose.dx ?? 0);
  const ty = stage.cy - 540 - (pose.fy + bar - (h + bar) / 2) * s + (pose.dy ?? 0);
  const radius = device === 'browser' ? 12 : 56;
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        perspective: 3200,
        perspectiveOrigin: '50% 40%',
        // Keeps a zoomed page out of the title band above the stage.
        maskImage: device === 'browser' ? 'linear-gradient(180deg, transparent 210px, black 310px)' : undefined
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 960 - w / 2,
          top: 540 - (h + bar) / 2,
          width: w,
          height: h + bar,
          transform: `translate(${tx}px, ${ty}px) rotateX(${pose.rx}deg) rotateY(${pose.ry}deg) rotateZ(${pose.rz}deg) scale(${s})`,
          borderRadius: radius,
          overflow: 'hidden',
          background: 'white',
          boxShadow:
            device === 'phone'
              ? `0 0 0 ${10 / s}px oklch(17% 0.01 280), 0 0 0 ${11 / s}px oklch(100% 0 0 / 0.14), 0 40px 120px -20px oklch(0% 0 0 / 0.8)`
              : `0 0 0 ${1 / s}px oklch(100% 0 0 / 0.14), 0 50px 140px -30px oklch(0% 0 0 / 0.85), 0 0 200px -40px oklch(59.6% 0.22 292 / 0.28)`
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
              background: 'oklch(96.5% 0.004 280)',
              borderBottom: '1px solid oklch(90% 0.006 280)'
            }}
          >
            {[0, 1, 2].map((i) => (
              <span key={i} style={{ width: 11, height: 11, borderRadius: 6, background: 'oklch(86% 0.006 280)' }} />
            ))}
            <span
              style={{
                margin: '0 auto',
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                padding: '4px 110px',
                borderRadius: 7,
                background: 'oklch(92.5% 0.005 280)',
                fontFamily: UI,
                fontSize: 13,
                color: 'oklch(42% 0.015 280)'
              }}
            >
              <svg width="10" height="12" viewBox="0 0 10 12">
                <rect x="1" y="5" width="8" height="6.5" rx="1.5" fill="oklch(55% 0.01 280)" />
                <path d="M3 5 V3.5 a2 2 0 0 1 4 0 V5" fill="none" stroke="oklch(55% 0.01 280)" strokeWidth="1.3" />
              </svg>
              {url}
            </span>
            <span style={{ width: 49 }} />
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
          {callouts.map((c) => (
            <CalloutBox key={c.label} c={c} t={t} scale={s} />
          ))}
          <Pointer capture={capture} t={t} scale={s} />
        </div>
      </div>
    </div>
  );
};
