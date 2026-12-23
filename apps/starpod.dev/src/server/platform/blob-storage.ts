import { del, list, put } from '@vercel/blob';

import type { Storage, StoredImage } from './types';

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
      const images: StoredImage[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ prefix: `photos/${prefix}`, cursor, token });
        images.push(...page.blobs.map(({ url, size, uploadedAt }) => ({ url, size, uploadedAt: uploadedAt.getTime() })));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return images;
    },
    async deleteImages(urls) {
      if (urls.length > 0) await del(urls, { token });
    }
  };
}
