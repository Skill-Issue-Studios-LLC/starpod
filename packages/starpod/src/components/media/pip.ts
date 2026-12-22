/**
 * Picture-in-picture you can throw. Grab the floating picture (even
 * mid-flight: hold() freezes it where its pixels are), drag it, and let go:
 * it is tossed to the corner the throw is heading for, or into the player bar
 * when dropped on it, with a PropFLIP from the pixels under the pointer at the
 * hand's speed. Corners are anchors in CSS (player.css); this only decides
 * which one.
 *
 * Client-only; started once by the media engine.
 */
import { fling, hold, nudge, reducedMotion, type FlipProps } from '../../motion/propflip';
import { coast, trail, type Point, type Trail } from '../../motion/trail';
import { dockPicture, pictureDocked, pipCorner, type Corner } from '../state';

const THRESHOLD = 5;

type Room = Pick<DOMRect, 'left' | 'top' | 'width' | 'height' | 'bottom'>;

/** The corner of the room the point is nearest to, or the bar below the room. */
function zoneAt(room: Room, { x, y }: Point): Corner | 'dock' {
  if (y > room.bottom) {
    return 'dock';
  }
  const north = y < room.top + room.height / 2;
  const west = x < room.left + room.width / 2;
  return north ? (west ? 'nw' : 'ne') : west ? 'sw' : 'se';
}

/**
 * Where a picture let go of at `at`, moving at `speed`, ends up. Only a hand
 * that lets go over the bar docks it: a throw stays in the room.
 */
export function landing(room: Room, at: Point, speed: Point): Corner | 'dock' {
  return at.y > room.bottom
    ? 'dock'
    : zoneAt(room, {
        x: coast(at.x, speed.x),
        y: Math.min(room.bottom, coast(at.y, speed.y))
      });
}

export function startPip(outer: HTMLElement, place: (mode?: 'again') => void) {
  const flyer = outer.firstElementChild as HTMLElement;
  let drag: {
    x: number;
    y: number;
    p: FlipProps | null;
    at: Point;
    trail: Trail;
    zone: Corner | 'dock' | null;
  } | null = null;
  let dragged = false;
  // The room's rect, read once per drag before anything moves (reading it
  // after each nudge would lay the page out on every move), and again only
  // if the page scrolls or resizes under the drag.
  let room: DOMRect | null = null;
  const forget = () => (room = null);
  const roomNow = () =>
    (room ??= document.querySelector('[data-player-room]')!.getBoundingClientRect());

  const mark = (zone: Corner | 'dock' | null) => {
    for (const target of document.querySelectorAll<HTMLElement>('[data-pip-zone]')) {
      target.toggleAttribute('data-hot', target.dataset.pipZone === zone);
    }
  };

  flyer.addEventListener('pointerdown', (event) => {
    if (event.button || outer.dataset.station !== 'corner') {
      return;
    }
    flyer.setPointerCapture(event.pointerId);
    const at = { x: event.clientX, y: event.clientY };
    drag = { ...at, p: null, at, trail: trail(event), zone: null };
    dragged = false;
  });

  flyer.addEventListener('pointermove', (event) => {
    if (!drag) {
      return;
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.trail.add(event);
    roomNow();
    if (!drag.p) {
      if (Math.hypot(dx, dy) < THRESHOLD) {
        return;
      }
      drag.p = hold(flyer);
      outer.dataset.held = '';
      addEventListener('scroll', forget, { capture: true, passive: true });
      addEventListener('resize', forget, { passive: true });
    }
    nudge(flyer, { ...drag.p, tx: drag.p.tx + dx, ty: drag.p.ty + dy });
    drag.at = { x: event.clientX, y: event.clientY };
    const zone = zoneAt(roomNow(), drag.at);
    if (zone !== drag.zone) {
      drag.zone = zone;
      mark(zone);
    }
  });

  const drop = (event: PointerEvent) => {
    if (!drag) {
      return;
    }
    const { p, at } = drag;
    const speed = drag.trail.velocity(event.timeStamp);
    const zone = p && landing(roomNow(), at, speed);
    drag = null;
    forget();
    removeEventListener('scroll', forget, { capture: true });
    removeEventListener('resize', forget);
    mark(null);
    if (!zone) {
      return;
    }
    dragged = true;
    delete outer.dataset.held;
    if (reducedMotion()) {
      flyer.style.transition = '';
      nudge(flyer, { tx: 0, ty: 0, sx: 1, sy: 1 });
    }
    fling(flyer, speed);
    const before = [pipCorner.value, pictureDocked.value].join();
    if (zone === 'dock') {
      dockPicture(true);
    } else {
      pipCorner.value = zone;
    }
    // Let go where it came from: nothing changed, so fly it home explicitly.
    if ([pipCorner.value, pictureDocked.value].join() === before) {
      place('again');
    }
  };
  flyer.addEventListener('pointerup', drop);
  flyer.addEventListener('pointercancel', drop);

  // A drag is not a click: the picture opens its episode only when tapped.
  flyer.addEventListener(
    'click',
    (event) => {
      if (dragged) {
        dragged = false;
        event.stopImmediatePropagation();
      }
    },
    true
  );
}
