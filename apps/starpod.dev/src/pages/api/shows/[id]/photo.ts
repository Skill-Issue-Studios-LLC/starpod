import type { APIRoute } from 'astro';

import { accountOf, ownedShow, problem, tooMany } from '../../../../server/http';
import { checkImage } from '../../../../server/images';
import { canStoreImage } from '../../../../server/limits';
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
  const url = await platform.storage.putImage(
    `${kind === 'logo' ? 'logos' : 'people'}/${show.id}/${crypto.randomUUID()}.${checked.extension}`,
    bytes,
    checked.contentType
  );
  return Response.json({ url }, { status: 201 });
};
