import type { APIRoute } from 'astro';

import { accountOf, build, ownedShow, parseBody, tooMany } from '../../../../server/http';
import { canPreview, startPreview } from '../../../../server/limits';
import { ShowSettingsSchema } from '../../../../server/model';
import { deployPreview } from '../../../../server/publish';

export const prerender = false;

/** Builds the sent draft (the one the settings page saved) as a preview. */
export const POST: APIRoute = async ({ params, request, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const account = accountOf(locals);
  const verdict = await canPreview(account, show);
  if (!verdict.ok) return tooMany(verdict);
  const settings = await parseBody(request, ShowSettingsSchema);
  if (settings instanceof Response) return settings;
  const started = await startPreview(account, show);
  if (!started.ok) return tooMany(started);
  return build(() => deployPreview(show, settings, started.reserved));
};
