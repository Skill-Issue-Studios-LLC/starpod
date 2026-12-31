import type { APIRoute } from 'astro';

import { CONTACT } from '../../../../lib/product';
import { sameSettings } from '../../../../lib/same-settings';
import { checkoutUrl } from '../../../../server/checkout';
import { getShow } from '../../../../server/db/store';
import { accountOf, build, ownedShow, parseBody, problem } from '../../../../server/http';
import { underPublishCap } from '../../../../server/limits';
import { ShowSettingsSchema } from '../../../../server/model';
import { deploy, OverLimit } from '../../../../server/publish';
import { canGoLive } from '../../../../server/plan';

export const prerender = false;

/**
 * Publishes the sent draft, only if it is the one saved. On a plan that cannot go live it answers with
 * Standard's checkout instead, which returns to the settings page to publish.
 */
export const POST: APIRoute = async ({ params, request, locals, url }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  // Its subscription bills again once it resumes, so a second one would charge twice.
  if (show.plan.state === 'paused') {
    return problem(`Your subscription is paused. Resume it in the billing portal, or write to ${CONTACT}, then publish.`, 409);
  }
  if (!canGoLive(show.plan)) {
    const checkout = await checkoutUrl(show, locals.signedIn.user.email, `${url.origin}/app/${show.slug}`);
    return checkout ? Response.json({ checkout }) : problem('Your plan changed meanwhile. Reload the page.', 409);
  }
  const settings = await parseBody(request, ShowSettingsSchema);
  if (settings instanceof Response) return settings;
  // Only what is saved: another tab may have saved over the draft this
  // page meant, and publishing that is the owner's call. Read again now
  // the body is in, for a save that landed while it was on its way; one
  // after this is an edit made once Publish was under way.
  const saved = (await getShow(show.id))?.draft;
  if (!saved || !sameSettings(settings, saved)) {
    return Response.json(
      { error: 'Your draft changed in another tab. Load it to look it over, then publish.', conflict: 'draft' },
      { status: 409 }
    );
  }
  return build(() =>
    deploy(show, settings, undefined, {
      check: async () => {
        const verdict = await underPublishCap(accountOf(locals), show);
        if (!verdict.ok) throw new OverLimit(verdict);
      }
    })
  );
};
