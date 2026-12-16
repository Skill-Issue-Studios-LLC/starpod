import type { Storage } from '../types';

/** Images become data: URLs, so they persist in the database with no file server. */
export const fakeStorage: Storage = {
  async putImage(_name, data, contentType) {
    return `data:${contentType};base64,${Buffer.from(data).toString('base64')}`;
  }
};
