import type { APIRoute } from 'astro';

import { sameSettings } from '../../../../lib/same-settings';
import { build, ownedShow, parseBody, problem } from '../../../../server/http';
import { ShowSettingsSchema } from '../../../../server/model';
import { canGoLive } from '../../../../server/plan';
import { platform } from '../../../../server/platform';

export const prerender = false;

/**
 * Publishes the sent draft, only if it is the one saved. On a plan that cannot go live it answers with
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
  // Only what is saved: another tab may have saved over the draft this
  // page meant, and publishing that is the owner's call.
  if (!sameSettings(settings, show.draft)) {
    return problem('Your draft changed in another tab. Look it over, then publish.', 409);
  }
  return build(show, 'production', settings);
};
