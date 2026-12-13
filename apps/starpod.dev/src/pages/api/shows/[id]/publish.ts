import type { APIRoute } from 'astro';

import { ownedShow, parseBody } from '../../../../server/http';
import { ShowSettingsSchema } from '../../../../server/model';
import { canGoLive } from '../../../../server/plan';
import { platform } from '../../../../server/platform';
import { buildSettings } from './_build';

export const prerender = false;

/**
 * Publishes the sent draft (the one the settings page saved). On a plan that cannot go live it answers with
 * Standard's checkout instead, which returns to the settings page to publish.
 */
export const POST: APIRoute = async ({ params, request, locals, url }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (!canGoLive(show.plan)) {
    const page = `${url.origin}/app/${show.slug}`;
    const checkout = await platform.billing.checkoutSubscription({
      showId: show.id,
      email: locals.signedIn.user.email,
      successUrl: `${page}?subscribed=1`,
      cancelUrl: page
    });
    return Response.json({ checkout: checkout.url });
  }
  const settings = await parseBody(request, ShowSettingsSchema);
  if (settings instanceof Response) return settings;
  return buildSettings(show, 'production', settings);
};
