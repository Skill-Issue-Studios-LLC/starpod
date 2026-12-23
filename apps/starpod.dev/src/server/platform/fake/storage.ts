import type { Storage, StoredImage } from '../types';
import { readJson, updateJson } from './files';

const FILE = '.data/fake-storage.json';
type State = Record<string, StoredImage>;

/** Images become data: URLs, so they show with no file server; the file lists which are stored. */
export const fakeStorage: Storage = {
  async putImage(name, data, contentType) {
    const url = `data:${contentType};base64,${Buffer.from(data).toString('base64')}`;
    updateJson<State>(FILE, {}, (state) => ({ ...state, [name]: { url, size: data.length, uploadedAt: Date.now() } }));
    return url;
  },
  async listImages(prefix) {
    return Object.entries(readJson<State>(FILE, {}))
      .filter(([name]) => name.startsWith(prefix))
      .map(([, image]) => image);
  },
  async deleteImages(urls) {
    updateJson<State>(FILE, {}, (state) => Object.fromEntries(Object.entries(state).filter(([, { url }]) => !urls.includes(url))));
  }
};
