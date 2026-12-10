import type { APIRoute } from 'astro';

import { ownedShow, problem } from '../../../../server/http';
import { platform } from '../../../../server/platform';

export const prerender = false;

const TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};
const MAX_BYTES = 5 * 1024 * 1024;

/** Stores a person's photo or a sponsor's logo and answers with its URL. */
export const POST: APIRoute = async ({ params, request, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const photo = (await request.formData().catch(() => null))?.get('photo');
  if (!(photo instanceof File)) return problem('Choose a photo to upload.', 400);
  const extension = TYPES[photo.type];
  if (!extension) return problem('Use a JPEG, PNG or WebP photo.', 415);
  if (photo.size > MAX_BYTES) return problem('Use a photo under 5 MB.', 413);
  const url = await platform.storage.putImage(
    `people/${show.id}/${crypto.randomUUID()}.${extension}`,
    new Uint8Array(await photo.arrayBuffer()),
    photo.type
  );
  return Response.json({ url }, { status: 201 });
};
