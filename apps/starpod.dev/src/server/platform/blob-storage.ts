import { put } from '@vercel/blob';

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
    }
  };
}
