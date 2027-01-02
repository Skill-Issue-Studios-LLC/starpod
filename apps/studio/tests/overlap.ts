// Runs requests at once, on the real server code, in an order that a test
// picks: each stops before every call to the database or the host, and one
// at a time goes on. A list of turns says which, and what goes wrong there,
// so fast-check can look for a bad order and cut it down to the shortest.
import { AsyncLocalStorage } from 'node:async_hooks';

import { vi } from 'vitest';

import { fc } from './properties';

/**
 * More than the other properties get: a bad order is rarer than a bad value.
 * It takes thousands to find a new one, so look now and then (properties.ts
 * says how), and pin what you find as one of the test's `examples`.
 */
export const OVERLAP_RUNS = { numRuns: Number(process.env.PROPERTY_RUNS ?? 1000) };

/** The call failed or its answer was lost, as a test had it. */
export class Lost extends Error {}

/**
 * One request runs until something happens, `after` that many more calls: a
 * few such moments find more than a coin tossed at every call, which hardly
 * ever lets one request finish while another waits.
 * `switch`: another request goes on. `stall`: its next call to the host, or
 * renewal of a lock, waits until no other request can go on, and three minutes
 * pass, longer than a lock's lease: that is where a stall does harm. `unsent` and `lost`: its next call to the host
 * fails, before or after the host has done it. `die`: the function is killed,
 * with whatever it holds.
 */
export type Turn = { after: number; to: number; what: 'switch' | 'stall' | 'unsent' | 'lost' | 'die' };
/** With none, every request runs to its end in the order they came. */
export const turns = fc.array(
  fc.record({
    after: fc.nat({ max: 15 }),
    to: fc.nat({ max: 2 }),
    what: fc.constantFrom('switch' as const, 'switch' as const, 'stall' as const, 'stall' as const, 'unsent' as const, 'lost' as const, 'die' as const)
  }),
  { maxLength: 5, size: 'max' }
);

type Request = { name: string; over: boolean; last?: string };
type Call = { request: Request; name: string; ofHost: boolean; stalled?: true; go: (fault?: 'unsent' | 'lost') => void };

const STALL_MS = 3 * 60_000;
const current = new AsyncLocalStorage<Request>();
let waiting: Call[] = [];
let making = 0;

const settled = async () => {
  for (let quiet = 0; quiet < 2; quiet = making > 0 ? 0 : quiet + 1) await new Promise((done) => setImmediate(done));
};

/** `fn`, which waits for its turn when a request in `together` calls it. */
export function inTurn<A extends unknown[], R>(name: string, ofHost: boolean, fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args) => {
    const request = current.getStore();
    const make = async () => {
      making += 1;
      try {
        // What it calls in turn is part of it.
        return await current.exit(() => fn(...args));
      } finally {
        making -= 1;
      }
    };
    if (!request) return make();
    if (request.over) return new Promise<never>(() => {});
    const fault = await new Promise<'unsent' | 'lost' | undefined>((go) => waiting.push({ request, name, ofHost, go }));
    if (fault === 'unsent') throw new Lost(`${name} was not sent`);
    const answer = await make();
    if (fault === 'lost') throw new Lost(`The answer of ${name} was lost`);
    return answer;
  };
}

/** Every function of a module or an interface, each waiting for its turn. */
export const allInTurn = <T extends object>(of: T, ofHost: boolean): T =>
  Object.fromEntries(
    Object.entries(of).map(([name, value]) => [name, typeof value === 'function' && !/^class\b/.test(String(value)) ? inTurn(name, ofHost, value as never) : value])
  ) as T;

/**
 * Runs the requests at once, to their end or their death, and says what
 * happened, in order. Needs fake `Date` and `setTimeout`. With
 * `renewedCallsLand`, a call to the host right after its lock was renewed
 * doesn't stall: for calls that give up well inside the lease.
 */
export async function together(
  requests: Record<string, () => Promise<unknown>>,
  turns: readonly Turn[],
  { renewedCallsLand = false } = {}
): Promise<string[]> {
  const log: string[] = [];
  waiting = [];
  const running = Object.entries(requests).map(([name, start]) => {
    const request: Request = { name, over: false };
    const end = (how: string) => {
      if (!request.over) log.push(`${name} ${how}`);
      request.over = true;
    };
    current.run(request, () => void start().then((answer) => end(`ended: ${JSON.stringify(answer)}`), (error) => end(`threw: ${error}`)));
    return request;
  });
  const left = turns.map((turn) => ({ ...turn }));
  let favorite = running[0];
  let fault: 'unsent' | 'lost' | undefined;
  for (let steps = 0; ; steps++) {
    if (steps > 5000) throw new Error(`The requests never end:\n${log.slice(-40).join('\n')}`);
    await settled();
    waiting = waiting.filter(({ request }) => !request.over);
    if (running.every((request) => request.over)) return log;
    if (waiting.length === 0) {
      await vi.advanceTimersByTimeAsync(500);
      continue;
    }
    const ready = waiting.filter((call) => !call.stalled);
    const next = ready.find(({ request }) => request === favorite) ?? ready[0] ?? waiting[0];
    favorite = next.request;
    const others = running.filter((request) => request !== favorite && !request.over);
    const turn = left[0];
    const mayStall = next.name === 'renewLock' || (next.ofHost && !(renewedCallsLand && favorite.last === 'renewLock'));
    if (turn && turn.after-- <= 0 && (turn.what !== 'stall' || mayStall)) {
      left.shift();
      if (turn.what === 'unsent' || turn.what === 'lost') {
        fault = turn.what;
      } else {
        if (turn.what === 'stall') {
          next.stalled = true;
          vi.setSystemTime(Date.now() + STALL_MS);
          log.push(`${favorite.name} stalls before ${next.name}`);
        } else if (turn.what === 'die') {
          favorite.over = true;
          log.push(`${favorite.name} is killed before ${next.name}`);
        }
        if (others.length > 0) favorite = others[turn.to % others.length];
        continue;
      }
    }
    waiting.splice(waiting.indexOf(next), 1);
    vi.setSystemTime(Date.now() + 10);
    const now = next.ofHost ? fault : undefined;
    if (now) fault = undefined;
    log.push(`${next.request.name}: ${next.name}${now ? ` (${now})` : ''}`);
    next.request.last = next.name;
    next.go(now);
  }
}
