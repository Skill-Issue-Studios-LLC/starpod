import type { Storage } from '../types';
import { readState, updateState } from './state';

const FILE = '.data/fake-storage.json';
/** The URL of each stored picture, by name. */
type State = Record<string, string>;

/**
 * Images become data: URLs, so they show with no file server; the file lists
 * which are stored. The name in the URL tells two uploads of one file apart.
 */
export const fakeStorage: Storage = {
  async putImage(name, data, contentType) {
    const url = `data:${contentType};name=${encodeURIComponent(name)};base64,${Buffer.from(data).toString('base64')}`;
    await updateState<State>(FILE, {}, (state) => ({ ...state, [name]: url }));
    return url;
  },
  async listImages(prefix) {
    return Object.entries(await readState<State>(FILE, {})).flatMap(([name, url]) => (name.startsWith(prefix) ? [url] : []));
  },
  async deleteImages(urls) {
    await updateState<State>(FILE, {}, (state) => Object.fromEntries(Object.entries(state).filter(([, url]) => !urls.includes(url))));
  }
};
