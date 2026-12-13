import type { APIRoute } from 'astro';

import { ownedShow, parseBody } from '../../../../server/http';
import { ShowSettingsSchema } from '../../../../server/model';
import { buildSettings } from './_build';

export const prerender = false;

/** Builds the sent draft (the one the settings page saved) as a preview. */
export const POST: APIRoute = async ({ params, request, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const settings = await parseBody(request, ShowSettingsSchema);
  if (settings instanceof Response) return settings;
  return buildSettings(show, 'preview', settings);
};
