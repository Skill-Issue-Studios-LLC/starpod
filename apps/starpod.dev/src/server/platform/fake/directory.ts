import type { Directory, ListedShow } from '../types';
import { readState } from './state';

/** The shows the fake lists, for a test to write. */
export const DIRECTORY_FILE = '.data/fake-directory.json';

const DEFAULT: ListedShow[] = [
  {
    appleId: '1552776603',
    title: 'Whiskey Web and Whatnot',
    author: 'Skill Issue Studios',
    feedUrl: 'https://rss2.flightcast.com/w7bqgc792i30fd43a32uawx0.xml'
  }
];

const shows = () => readState(DIRECTORY_FILE, DEFAULT);

/** Finds shows whose title has every word typed. "apple is down" acts out an outage. */
export const fakeDirectory: Directory = {
  async search(name) {
    const words = name.toLowerCase().split(/\s+/);
    if (words.join(' ') === 'apple is down') throw new Error('The fake directory is down');
    return (await shows()).filter(({ title }) => words.every((word) => title.toLowerCase().includes(word)));
  },
  lookup: async (appleId) => (await shows()).find((show) => show.appleId === appleId)
};
