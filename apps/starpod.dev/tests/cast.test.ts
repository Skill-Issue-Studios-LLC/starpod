import * as v from 'valibot';
import { describe, expect, test } from 'vitest';

import {
  castOf,
  type Person,
  PersonSchema,
  type Role,
  roleOn,
  sponsorLinkOn,
  sponsorsOf,
  SponsorSchema,
  withHosting,
  withRole,
  withSponsored,
  withSponsorLink
} from '../src/server/cast';

// Whiskey Web and Whatnot's shape, in eight episodes, oldest first: Robbie
// hosts throughout, Chuck hosts until e4, Adam from e5. Before taking over,
// Adam guest-hosted e2 and was an ordinary guest on e3; Robbie missed e6; Jane
// guested once.
const episodes = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'];
const person = (id: string, fields: Partial<Person> = {}): Person => ({
  id,
  name: id,
  bio: '',
  photo: null,
  exceptions: {},
  ...fields
});
const robbie = person('robbie', { hosting: {}, exceptions: { e6: 'absent' } });
const chuck = person('chuck', { hosting: { until: 'e4' } });
const adam = person('adam', { hosting: { from: 'e5' }, exceptions: { e2: 'host', e3: 'guest' } });
const jane = person('jane', { exceptions: { e7: 'guest' } });
const people = [robbie, chuck, adam, jane];

const castAt = (id: string, of = people) =>
  Object.fromEntries(castOf(of, episodes).get(id)!.map((m) => [m.personId, m.role]));

describe('castOf', () => {
  test('the hosts of each era, from their runs alone', () => {
    expect(castAt('e1')).toEqual({ robbie: 'host', chuck: 'host' });
    expect(castAt('e4')).toEqual({ robbie: 'host', chuck: 'host' });
    expect(castAt('e5')).toEqual({ robbie: 'host', adam: 'host' });
    expect(castAt('e8')).toEqual({ robbie: 'host', adam: 'host' });
  });

  test('a guest host is a host on that episode, beside the regular hosts', () => {
    expect(castAt('e2')).toEqual({ robbie: 'host', chuck: 'host', adam: 'host' });
  });

  test('a future host who guested earlier is a guest there', () => {
    expect(castAt('e3')).toEqual({ robbie: 'host', chuck: 'host', adam: 'guest' });
  });

  test('an absent host is left out of that episode only', () => {
    expect(castAt('e6')).toEqual({ adam: 'host' });
    expect(castAt('e7')).toEqual({ robbie: 'host', adam: 'host', jane: 'guest' });
  });

  test('a host on an episode inside their own run can be a guest there instead', () => {
    const guesting = withRole(robbie, episodes, ['e3'], 'guest');
    expect(castAt('e3', [guesting, chuck])).toEqual({ robbie: 'guest', chuck: 'host' });
  });

  test('nobody is listed twice on an episode', () => {
    for (const [, cast] of castOf(people, episodes)) {
      expect(new Set(cast.map((m) => m.personId)).size).toBe(cast.length);
    }
  });

  test('an episode the feed no longer has is ignored, and new ones follow the runs', () => {
    const later = [...episodes.slice(1), 'e9'];
    const cast = castOf([chuck, adam], later);
    expect(cast.has('e1')).toBe(false);
    expect(Object.fromEntries(cast.get('e9')!.map((m) => [m.personId, m.role]))).toEqual({ adam: 'host' });
  });

  test('a run whose end the feed lost covers nothing, so a former host is not credited with everything', () => {
    const lost = person('chuck', { hosting: { until: 'gone' }, exceptions: { e1: 'host' } });
    const cast = castOf([lost], episodes);
    expect(cast.get('e1')).toEqual([{ personId: 'chuck', role: 'host' }]);
    expect(cast.get('e2')).toEqual([]);
    expect(cast.get('e8')).toEqual([]);
  });

  test('a run that ends before it starts covers nothing', () => {
    const backwards = person('x', { hosting: { from: 'e6', until: 'e2' } });
    expect([...castOf([backwards], episodes).values()].flat()).toEqual([]);
  });

  test('a run of one episode', () => {
    const once = person('x', { hosting: { from: 'e4', until: 'e4' } });
    expect(episodes.filter((id) => roleOn(once, id, episodes))).toEqual(['e4']);
  });

  test('no hosting and no exceptions: on no episode', () => {
    expect([...castOf([person('nobody')], episodes).values()].flat()).toEqual([]);
  });
});

describe('withRole stores only departures from the run, and absences', () => {
  test('ticking a host on their own run stores nothing', () => {
    expect(withRole(adam, episodes, ['e7'], 'host').exceptions).toEqual(adam.exceptions);
  });

  test('unticking a host inside their run stores them absent, and ticking back forgets it', () => {
    const away = withRole(adam, episodes, ['e7'], null);
    expect(away.exceptions.e7).toBe('absent');
    expect(withRole(away, episodes, ['e7'], 'host').exceptions).toEqual(adam.exceptions);
  });

  test('a guest host outside the run is stored, and clearing it stores an absence', () => {
    const guestHost = withRole(chuck, episodes, ['e6'], 'host');
    expect(guestHost.exceptions).toEqual({ e6: 'host' });
    // Kept so the episode's feed tags do not bring them back.
    expect(withRole(guestHost, episodes, ['e6'], null).exceptions).toEqual({ e6: 'absent' });
  });

  test('an episode id that names an Object property is not an exception', () => {
    expect(roleOn({ ...chuck, exceptions: {} }, 'toString', [...episodes, 'toString'])).toBeNull();
  });

  test('moving between roles keeps one entry for the episode', () => {
    const guest = withRole(adam, episodes, ['e2'], 'guest');
    expect(guest.exceptions).toEqual({ e2: 'guest', e3: 'guest' });
  });

  test('many episodes at once match one at a time', () => {
    for (const role of ['host', 'guest', null] as const) {
      const oneByOne = episodes.reduce((who, id) => withRole(who, episodes, [id], role), adam);
      expect(withRole(adam, episodes, episodes, role)).toEqual(oneByOne);
    }
  });

  test('every edit, on every episode, gives exactly the role asked and nothing redundant', () => {
    const roles: Array<Role | null> = ['host', 'guest', null];
    for (const who of people) {
      for (const id of episodes) {
        for (const role of roles) {
          const next = withRole(who, episodes, [id], role);
          expect(roleOn(next, id, episodes)).toBe(role);
          for (const other of episodes.filter((e) => e !== id)) {
            expect(roleOn(next, other, episodes)).toBe(roleOn(who, other, episodes));
          }
          const bare = withHosting({ ...next, exceptions: {} }, episodes, next.hosting);
          for (const [episode, exception] of Object.entries(next.exceptions)) {
            const run = roleOn(bare, episode, episodes);
            if (exception !== 'absent') expect(exception).not.toBe(run);
          }
        }
      }
    }
  });
});

describe('withHosting', () => {
  test('starting a run earlier drops a guest-host entry it now covers, and keeps the guest one', () => {
    const earlier = withHosting(adam, episodes, { from: 'e2' });
    expect(earlier.exceptions).toEqual({ e3: 'guest' });
    expect(roleOn(earlier, 'e2', episodes)).toBe('host');
    expect(roleOn(earlier, 'e3', episodes)).toBe('guest');
  });

  test('ending a run keeps absences, which also hold off feed tags', () => {
    const ended = withHosting(robbie, episodes, { until: 'e5' });
    expect(ended.exceptions).toEqual({ e6: 'absent' });
    expect(roleOn(ended, 'e6', episodes)).toBe(null);
  });

  test('no longer a host keeps the episodes decided one by one', () => {
    const former = withHosting(adam, episodes, undefined);
    expect(episodes.filter((id) => roleOn(former, id, episodes))).toEqual(['e2', 'e3']);
  });
});

describe('sponsors', () => {
  const acme = { id: 'acme', name: 'Acme', url: 'https://acme.test', logo: null, episodes: ['e2', 'e5'] };
  const bolt = { id: 'bolt', name: 'Bolt', url: 'https://bolt.test', logo: null, episodes: ['e5', 'gone'] };

  test('each episode lists its sponsors, and an episode the feed lost is ignored', () => {
    const by = sponsorsOf([acme, bolt], episodes);
    expect(by.get('e5')).toEqual(['acme', 'bolt']);
    expect(by.get('e2')).toEqual(['acme']);
    expect(by.get('e1')).toEqual([]);
    expect(by.has('gone')).toBe(false);
  });

  test('ticking an episode twice keeps it once, and unticking removes it', () => {
    expect(withSponsored(withSponsored(acme, 'e7', true), 'e7', true).episodes).toEqual(['e2', 'e5', 'e7']);
    expect(withSponsored(acme, 'e2', false).episodes).toEqual(['e5']);
  });

  test('an episode’s own link goes with the episode, and an empty one is none', () => {
    const linked = withSponsorLink(withSponsorLink(acme, 'e2', 'https://a.test/2'), 'e5', 'https://a.test/5');
    expect(linked.links).toEqual({ e2: 'https://a.test/2', e5: 'https://a.test/5' });
    expect(withSponsorLink(linked, 'e2', '').links).toEqual({ e5: 'https://a.test/5' });
    const without = withSponsored(withSponsored(linked, 'e2', false), 'e5', false);
    expect(without.links).toBeUndefined();
    expect(sponsorLinkOn(linked, 'e5')).toBe('https://a.test/5');
    expect(sponsorLinkOn(linked, 'constructor')).toBeUndefined();
  });
});

describe('parsing at the boundary', () => {
  test('one role per episode is the shape itself; an unknown role is refused', () => {
    expect(v.safeParse(PersonSchema, adam).success).toBe(true);
    expect(v.safeParse(PersonSchema, { ...adam, exceptions: { e2: 'cohost' } }).success).toBe(false);
  });

  test('a sponsor listing an episode twice is refused', () => {
    const twice = { id: 'a', name: 'A', url: 'https://a.test', logo: null, episodes: ['e1', 'e1'] };
    expect(v.safeParse(SponsorSchema, twice).success).toBe(false);
  });
});
