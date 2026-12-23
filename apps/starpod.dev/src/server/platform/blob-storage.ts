import { del, list, put } from '@vercel/blob';

import type { Storage } from './types';

export function blobStorage(token: string): Storage {
  return {
    async putImage(name, data, contentType) {
      const blob = await put(`photos/${name}`, Buffer.from(data), {
        access: 'public',
        addRandomSuffix: true,
        contentType,
        token
      });
      return blob.url;
    },
    async listImages(prefix) {
      const urls: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ prefix: `photos/${prefix}`, cursor, token });
        urls.push(...page.blobs.map((blob) => blob.url));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return urls;
    },
    async deleteImages(urls) {
      if (urls.length > 0) await del(urls, { token });
    }
  };
}
