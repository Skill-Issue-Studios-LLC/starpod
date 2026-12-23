import type { APIRoute } from 'astro';

import { noSuchShow, ownedShow, problem, tooMany } from '../../../../server/http';
import { checkImage } from '../../../../server/images';
import { canKeepImages } from '../../../../server/limits';
import { deleteUnusedImages, storeImage } from '../../../../server/photos';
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
  // Counted once it is stored, so uploads at once can't all pass.
  const kept = await deleteUnusedImages(show.id);
  const verdict = kept && canKeepImages(kept);
  if (verdict?.ok) return Response.json({ url }, { status: 201 });
  await platform.storage.deleteImages([url]);
  return verdict ? tooMany(verdict) : noSuchShow();
};
