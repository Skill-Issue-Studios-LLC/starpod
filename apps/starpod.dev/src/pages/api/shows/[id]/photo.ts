import type { APIRoute } from 'astro';

import { CONTACT } from '../../../../lib/product';
import { getShow } from '../../../../server/db/store';
import { accountOf, noSuchShow, ownedShow, problem, tooMany } from '../../../../server/http';
import { checkImage } from '../../../../server/images';
import { canStoreImage, IMAGES_PER_SHOW } from '../../../../server/limits';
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
  // Counted last, so a file that was turned away uses nothing up.
  const verdict = await canStoreImage(accountOf(locals));
  if (!verdict.ok) return tooMany(verdict);
  const url = await storeImage(show.id, kind, checked, bytes);
  // Counted once it is stored, so uploads at once can't all pass. If storage
  // or the database can't answer, the picture stays, and its owner gets it:
  // storage that can't list it may not delete it either, and one left behind
  // would use up a place. One of a deleted show goes with the hourly pass.
  const unsure = (error: unknown) => console.error(`[photos] could not check ${show.slug}'s upload; it stays`, error);
  const images = await imagesOf(show.id).catch((error: unknown) => (unsure(error), []));
  // After the count, which can take a while: the show may have been deleted during it, and the picture with it.
  const current = await getShow(show.id).catch((error: unknown) => (unsure(error), show));
  const full = images.length > IMAGES_PER_SHOW;
  if (current && !full) return Response.json({ url }, { status: 201 });
  await platform.storage.deleteImages([url]).catch((error: unknown) =>
    console.error(`[photos] could not delete an upload ${show.slug} has no place for`, error)
  );
  return current
    ? problem(`This show has uploaded ${IMAGES_PER_SHOW} photos and logos, the most it can. Email ${CONTACT} if you need more.`, 429)
    : noSuchShow();
};
