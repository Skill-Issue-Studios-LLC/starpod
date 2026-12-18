import type { APIRoute } from 'astro';

import { accountOf, build, ownedShow, parseBody, tooMany } from '../../../../server/http';
import { canPreview } from '../../../../server/limits';
import { ShowSettingsSchema } from '../../../../server/model';

export const prerender = false;

/** Builds the sent draft (the one the settings page saved) as a preview. */
export const POST: APIRoute = async ({ params, request, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const verdict = await canPreview(accountOf(locals), show);
  if (!verdict.ok) return tooMany(verdict);
  const settings = await parseBody(request, ShowSettingsSchema);
  if (settings instanceof Response) return settings;
  return build(show, 'preview', settings);
};
