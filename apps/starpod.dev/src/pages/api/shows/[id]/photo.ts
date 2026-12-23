import type { APIRoute } from 'astro';

import { CONTACT } from '../../../../lib/product';
import { getShow } from '../../../../server/db/store';
import { noSuchShow, ownedShow, problem } from '../../../../server/http';
import { checkImage } from '../../../../server/images';
import { IMAGES_PER_SHOW } from '../../../../server/limits';
import { imagesOf, storeImage } from '../../../../server/photos';
import { platform } from '../../../../server/platform';

export const prerender = false;

/** Stores a person's photo or, with kind=logo, a sponsor's logo, and answers with its URL. */
export const POST: APIRoute = async ({ params, request, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const form = await request.formData().catch(() => null);
  const kind = form?.get('kind') === 'logo' ? 'logo' : 'photo';
  const file = form?.get('photo');
  if (!(file instanceof File)) return problem(`Choose a ${kind} to upload.`, 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = checkImage(kind, file.type, bytes);
  if (!checked.ok) return problem(checked.problem, checked.status);
  const url = await storeImage(show.id, kind, checked, bytes);
  let kept = false;
  try {
    // Counted once it is stored, so uploads at once can't all pass.
    const full = (await imagesOf(show.id)).length > IMAGES_PER_SHOW;
    kept = !full && Boolean(await getShow(show.id));
    if (kept) return Response.json({ url }, { status: 201 });
    return full
      ? problem(`This show has uploaded ${IMAGES_PER_SHOW} photos and logos, the most it can. Email ${CONTACT} if you need more.`, 429)
      : noSuchShow();
  } finally {
    if (!kept) await platform.storage.deleteImages([url]);
  }
};
