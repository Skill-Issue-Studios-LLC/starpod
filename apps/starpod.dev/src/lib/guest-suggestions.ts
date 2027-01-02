// The guests a show's own episodes name, read by rules from their titles and
// the opening of their show notes. Suggested, never added by themselves: the
// person an episode is about reads much like the person who was on it. Where
// a rule has to choose, it misses a guest rather than suggest nonsense.
import { nameSlug } from 'starpod/src/lib/cast.ts';
import { whoIsWho } from 'starpod/src/lib/identity.ts';

import type { Person } from '../server/cast';
import type { FeedEpisode, NotedEpisode } from '../server/feed';
import type { FeedSnapshot } from '../server/model';
import { castFileOf } from '../server/site/cast-file';

export type NamedGuest = {
  name: string;
  /** Newest first. `words` is the piece of the notes that names them; without it, the title does. */
  episodes: Array<{ id: string; words?: string }>;
};

/** How far into the notes a guest is introduced. */
const INTRODUCTION = 700;
/** A longer title is a mistake in the feed. */
const LONGEST_TITLE = 300;

const wordsOf = (list: string) => list.trim().split(/\s+/);

/** Before a name, and no part of it. */
const HONORIFICS = wordsOf(`
  Dr Prof Professor Doctor Rev Reverend Pastor Fr Father Sister Sir Dame Lord Lady Mr Mrs Ms Rabbi Bishop Senator Sen
  Rep Gov Governor Capt Captain Col Colonel Gen General Lt Lieutenant Sgt Major Judge President GM CEO Founder Coach
  Chef Attorney Lawyer Author Comedian Actor Actress Director Producer Showrunner Filmmaker Journalist Photographer
  Historian Researcher Scientist Artist Musician Singer Psychologist Therapist Economist Editor Host Detective Astrologer
`);
const HONORIFIC = String.raw`(?:${HONORIFICS.join('|')})\.?`;
const ONLY_HONORIFIC = new RegExp(`^${HONORIFIC}$`);

/** No name has one of these in it: a place, a team, a company or the start of another phrase does. */
const NOT_IN_NAMES = new Set(wordsOf(`
  the a an this that these how why what when where who our your my his her we you they it is are was in on at for from
  to of and or with by about as new real best live part episode season special christmas holiday year bonus introducing
  january february march april may june july august september october november december sep sept oct nov dec feb apr aug
  monday tuesday wednesday thursday friday saturday sunday podcast show radio news university college school church
  institute center centre foundation association society hospital department council committee network media studio
  studios press company inc llc group club team league cup game games bowl productions expeditions brands foods systems
  sounds ventures partners solutions world war street road city county state states united north south east west york
  los angeles las vegas san francisco zealand great britain apple spotify youtube patreon instagram facebook twitter
  black first second third early late more most no customs money memory interview interviews email lead aunt uncle
  founder author
`));

/** First names that are ordinary words too, so "Grace" beside "with grace" is still a name. */
const FIRST_NAMES = new Set(wordsOf(`
  al alan alex ali amber andy angel april art barb barry bart bell ben bill blake bob brad bran brook brooke buddy
  carol carter chance charity charles chase chris christian chuck clay cliff cody colt cooper crystal daisy dale dan
  dave david dawn dean dick don dot drake drew earl ed eve faith fern flora frank gale gay gene george glen grace grant
  guy hank harry hazel heath heather henry holly hope hunter iris ivy jack jade jake james jasmine jay jean jerry jess
  jim jimmy jo joe john josh joy june ken kit lance laurel lee lily liz marina mark marty mason mat matt max melody
  mercy mickey mike miles nancy nat ned nick nova olive opal paige parker pat patty paul pearl peg penny peter petra
  pierce piper pip poppy ralph randy ray reed reid rich rob robert robin rocky rod roger roman rose rowan ruby rusty
  sage sally sam sandy scout shane sierra skip sonny steve sue taylor ted terry tim tom tony trey trinity troy turner
  van vic victor victoria violet virginia wade warren will woody wren
`));

const WORD = String.raw`(?:\p{Lu}['’]\p{Lu}\p{Ll}+|\p{Lu}\p{Ll}+(?:['’-]?\p{Lu}\p{Ll}+){0,2}|(?:\p{Lu}\.){1,3}|\p{Lu}(?=\s\p{Lu}))`;
const PARTICLE = String.raw`(?:de|da|dos|del|della|di|la|le|van|von|der|den|ter|bin|al|el|du)`;
// Not somebody's ("Mike McCarthy’s future"), nor the start of more ("Joe Lamp’l", "Las Vegas Raiders GM").
const ENDS = String.raw`(?![\p{L}\p{N}'’]|\s(?!E[Pp]|P(?:ar)?t)\p{Lu})`;
const NAME = String.raw`(?:${HONORIFIC}\s){0,3}(?<![\p{L}\p{N}])(${WORD}(?:\s(?:${PARTICLE}\s){0,2}${WORD}){1,3})${ENDS}`;
const AND = String.raw`(?:,?\s(?:&|\+|and|und|y)\s|\s?/\s?)`;
// A comma lists people only on the way to an "and": "A Name, Senior Director" is one person.
const LISTED = String.raw`(?=(?:,\s\p{Lu}[^\s,]*(?:\s\p{Lu}[^\s,]*){1,3}){1,3}${AND}\p{Lu})`;
const NAMES = `${NAME}(?:(?:${AND}|${LISTED},\\s)${NAME})?(?:(?:${AND}|${LISTED},\\s)${NAME})?`;

/** "Topic with A Name", "Topic (feat. A Name and B Name)", "Guest: A Name". */
const TITLE_WITH = new RegExp(
  String.raw`(?:(?<!\p{L})(?:[Ww]ith|WITH|[Ff]t\.?|[Ff]eat\.?|[Ff]eaturing|[Gg]uests?:?|[Ii]nterview:|mit|avec)|(?<!\p{L})[Ww]/)\s?(?:(?:[Ss]pecial\s)?[Gg]uests?:?\s)?${NAMES}(?=\s*(?:$|[^\p{L}\s]|(?:of|from|on|at|von|aus|about|E[Pp]|Part)(?!\p{L})))`,
  'gu'
);
/** What comes before "with" when the title says what happened to someone, not who was on. */
const NO_TALK =
  /\b(?:(?:murder|death|killing|disappearance|case|trial|life|story|legacy|history|biography|obituary) of|sides?|deals?|dinner|lunch|moment|problem|trouble|wrong|fights?|match|feud|war|beef|breaks|obsessed|love|up|along|together) $/i;
/** "A Name: topic" and "12. A Name on a topic", or the same at the end. As often it's who the episode is about, so the notes must agree. */
const TITLE_START = new RegExp(
  String.raw`^(?:[^\p{L}]*(?:(?:[Ee]p(?:isode|\.)?|EP|[Ss]\d+\s?[Ee])?[\s#.]*\d+[\s\])]*[:.|–—-]*\s*)?)${NAMES}\s*(?:[:|–—,(-]|on\s|$)`,
  'u'
);
const TITLE_END = new RegExp(String.raw`[|–—:(-]\s*${NAMES}\s*\)?\s*(?:\|[^|]*|[(\[].*)?$`, 'u');

/** "joined by biologist A Name", "we talk to A Name", "our guest is A Name". */
const INTRODUCED = new RegExp(
  String.raw`(?<!\p{L})(?:joined (?:today |this week |in studio |once again |again )?by|guests?(?: today| this week)?(?: is| are|,|:)?|(?:talks?|talking|chats?|chatting|speaks?|speaking|spoke|talked|chatted|sits? down|sat down|catch(?:es)? up|conversation|interview|discussion) (?:to|with)|interviews|interviewing|welcomes?)\s(?:(?!(?:if|how|that|who|whose|what|when|where|why|about|for|in|on|is|are|was|were|of|from|by|to|including|like|with|as|at|after|before)\s)[a-z][a-z-]*(?:['’]s)?,?\s){0,7}${NAMES}`,
  'gu'
);
/** "A Name, who runs a farm, joins us", "A Name joins Dan to talk". */
const JOINS = new RegExp(
  String.raw`(?<!(?:from|of|at|and)\s)${NAME}(?:,[^.]{3,120},| \([^)]{0,80}\))?\s(?:(?:joins?|joined)\s(?:us|me|the (?:show|podcast|pod|program|crew)|host|(?:\S+\s){1,4}to (?:talk|discuss|break|share|preview|answer|explore|unpack|explain|review|recap|chat|walk|look|tell|pull))|returns to the (?:show|podcast)|is (?:our|my|today['’]s) guest|comes on|came on|stops by|is back on)(?!\p{L})`,
  'gu'
);
/** Said of another episode: "last week’s guest", "check out our interview with". */
const ELSEWHERE = /(?<!\p{L})(?:last|next|previous|previously|recent|earlier|upcoming|check out|listen to|his|her)\s[^.!?]{0,60}$/iu;
const TELLS = String.raw`,?\s(?:shares|explains|discusses|talks|tells|joins|reveals|breaks down|opens up|reflects|describes|walks)\s`;
const PROMO = /^(?:introducing|presenting|listen now|coming soon|what to listen)|trailer|new (?:podcast|show)\b/i;

const namesIn = (match: RegExpMatchArray | null) => (match ?? []).slice(1).filter(Boolean);
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words around a name, cut between words. */
function around(notes: string, at: number, name: string): string {
  const from = at > 60 ? notes.indexOf(' ', at - 60) + 1 : 0;
  const to = notes.length > at + name.length + 60 ? notes.lastIndexOf(' ', at + name.length + 60) : notes.length;
  return `${from ? '…' : ''}${notes.slice(from, to)}${to < notes.length ? '…' : ''}`;
}

/** What the whole feed says about its words: which are ordinary, and which names are on much of it. */
function vocabulary(show: Pick<FeedSnapshot, 'title' | 'author' | 'description' | 'people'>, episodes: readonly NotedEpisode[]) {
  const ordinary = new Set<string>();
  const pairs = new Map<string, number>();
  for (const { title, notes } of episodes) {
    const text = `${title} . ${notes}`;
    // Whole words only: an address ("mike@…") is no use of the word.
    for (const [word] of text.matchAll(/(?<=[\s("“])\p{Ll}{3,}(?=[,.;:!?)"”]*(?:\s|$))/gu)) ordinary.add(word);
    const here = [...text.matchAll(/(?<!\p{L})(\p{Lu}[\p{L}'’-]+)(?=\s(\p{Lu}[\p{L}-]+))/gu)].map(([, a, b]) => `${a} ${b}`.toLowerCase());
    for (const pair of new Set(here)) pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
  }
  const about = [show.title, show.author ?? '', show.description, ...show.people.map(({ name }) => name)].join('\n').toLowerCase();
  return {
    isName(name: string) {
      // "Dr Martha": a title and a first name.
      if (ONLY_HONORIFIC.test(name.split(' ')[0])) return false;
      const words = name.toLowerCase().split(' ');
      const full = words.filter((word) => /^\p{L}['’]?\p{L}/u.test(word) && !/^(?:[js]r|i+)$/.test(word));
      return (
        full.length > 1 &&
        !full.some((word) => NOT_IN_NAMES.has(word)) &&
        (FIRST_NAMES.has(words[0]) || !full.some((word) => ordinary.has(word)))
      );
    },
    /** One of the show's own: in what it says of itself, or on over a fifth of its episodes. */
    isRegular(name: string) {
      const words = name.toLowerCase().split(' ');
      if (about.includes(words.join(' ')) || about.includes(`${words[0]} ${words.at(-1)}`)) return true;
      const counts = words.slice(1).flatMap((word, i) => pairs.get(`${words[i]} ${word}`) ?? []);
      const on = counts.length ? Math.min(...counts) : 0;
      return on >= 4 && on > episodes.length / 5;
    }
  };
}

/** Everyone the episodes name as a guest, the newest first. */
export function findGuests(
  show: Pick<FeedSnapshot, 'title' | 'author' | 'description' | 'people'>,
  episodes: readonly NotedEpisode[]
): NamedGuest[] {
  const { isName, isRegular } = vocabulary(show, episodes);
  const found = new Map<string, NamedGuest>();
  for (const { id, title: whole, notes } of episodes.toReversed()) {
    const title = whole.slice(0, LONGEST_TITLE);
    if (PROMO.test(title)) continue;
    const add = (name: string, words?: string) => {
      if (!isName(name) || isRegular(name)) return;
      const key = nameSlug(name);
      const guest = found.get(key) ?? { name, episodes: [] };
      if (guest.episodes.at(-1)?.id === id) return;
      guest.episodes.push({ id, ...(words && { words }) });
      found.set(key, guest);
    };

    for (const match of title.matchAll(TITLE_WITH)) {
      if (NO_TALK.test(title.slice(0, match.index))) continue;
      for (const name of namesIn(match)) {
        // "Held Together with Bubble Gum": a name nobody knows has to be in the notes too.
        if (FIRST_NAMES.has(name.split(' ')[0].toLowerCase()) || notes.includes(name)) add(name);
      }
    }
    const opening = notes.slice(0, INTRODUCTION);
    const introduced = [INTRODUCED, JOINS]
      .flatMap((pattern) => [...opening.matchAll(pattern)])
      .filter((match) => !ELSEWHERE.test(opening.slice(0, match.index)));
    const agreed = new Set(introduced.flatMap(namesIn));
    for (const name of [TITLE_START, TITLE_END].flatMap((pattern) => namesIn(title.match(pattern)))) {
      if (agreed.has(name) || new RegExp(escaped(name) + TELLS, 'u').test(notes)) add(name);
    }
    for (const match of introduced) {
      for (const name of namesIn(match)) add(name, around(notes, match.index + match[0].indexOf(name), name));
    }
  }
  return [...found.values()];
}

/** "Dr. A Name" as "A Name": a title is no part of who somebody is. */
const LEADING_HONORIFICS = new RegExp(String.raw`^(?:${HONORIFIC}\s+)+(?=\S+\s+\S)`);
const withoutHonorifics = (name: string) => name.trim().replace(LEADING_HONORIFICS, '');

/** Every spelling of one person's name starts with the same three letters, so only those need comparing. */
const startOf = (name: string) => nameSlug(name).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 3);

/**
 * The ones to ask the owner about: not those on the show already, however
 * their name is spelled there, nor on the episodes whose own feed tags
 * credit them. Someone the tags credit elsewhere goes by the tags' spelling,
 * which is the one that joins them to those episodes once added.
 */
export function notYetOn(
  found: readonly NamedGuest[],
  people: readonly Person[],
  episodes: readonly FeedEpisode[]
): NamedGuest[] {
  const cast = castFileOf(people, [], episodes);
  const names = new Map(cast.people.map(({ id, name }) => [id, name]));
  const records = Object.groupBy(
    cast.people.map((record) => ({ ...record, name: withoutHonorifics(record.name) })),
    ({ name }) => startOf(name)
  );
  const who = new Map(
    [...Map.groupBy(found, ({ name }) => startOf(name))].map(([start, guests]) => [
      start,
      whoIsWho({ ...cast, people: records[start] ?? [] }, [], guests.map(({ name }) => ({ name, role: 'guest' })))
    ])
  );
  const onShow = new Set(people.map(({ id }) => id));
  const credited = new Set(cast.appearances.map(({ personId, episode }) => `${personId} ${episode}`));
  const order = new Map(episodes.map(({ id }, index) => [id, index]));
  const asked = new Map<string | NamedGuest, NamedGuest>();
  for (const guest of found) {
    const id = who.get(startOf(guest.name))?.byName(guest.name).record?.id;
    if (!id) {
      asked.set(guest, guest);
      continue;
    }
    if (onShow.has(id)) continue;
    // Two spellings in the notes can be the same person.
    const before = asked.get(id)?.episodes ?? [];
    const more = guest.episodes.filter(
      (episode) => !credited.has(`${id} ${episode.id}`) && !before.some((other) => other.id === episode.id)
    );
    const all = [...before, ...more].toSorted((a, b) => (order.get(b.id) ?? 0) - (order.get(a.id) ?? 0));
    if (all.length) asked.set(id, { name: names.get(id) ?? guest.name, episodes: all });
  }
  return [...asked.values()];
}
