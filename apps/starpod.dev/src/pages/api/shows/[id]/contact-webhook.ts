import type { APIRoute } from 'astro';
import * as v from 'valibot';

import { CONTACT } from '../../../../lib/product';
import { readWebhook } from '../../../../lib/webhook';
import { postToWebhook, WebhookFailed } from '../../../../server/contact-webhook';
import { saveContactWebhook } from '../../../../server/db/store';
import { accountOf, noSuchShow, ownedShow, parseBody, problem, tooMany } from '../../../../server/http';
import { canTryWebhook } from '../../../../server/limits';
import { allowPrivate } from '../../../../server/public-fetch';

export const prerender = false;

const BodySchema = v.object({ url: v.nullable(v.string()) });

/**
 * Has the show's contact form messages sent to a webhook, once it has taken a
 * test message, or with null, emailed to the owner again. Answers with what
 * was saved. It applies at once: sites pass messages to Studio (contact.ts).
 */
export const PUT: APIRoute = async ({ params, request, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const body = await parseBody(request, BodySchema);
  if (body instanceof Response) return body;
  if (body.url === null) {
    return (await saveContactWebhook(show.id, show.ownerId, null)) ? Response.json({ url: null }) : noSuchShow();
  }

  const read = readWebhook(body.url, { http: allowPrivate() });
  if (!read.ok) return problem(read.problem, 422);
  const verdict = await canTryWebhook(accountOf(locals));
  if (!verdict.ok) return tooMany(verdict);
  try {
    await postToWebhook(read.url, {
      show: show.feed.title,
      name: 'Starpod',
      replyTo: CONTACT,
      message: 'This is a test. Messages from your site’s contact form will arrive here.'
    });
  } catch (error) {
    if (!(error instanceof WebhookFailed)) throw error;
    return problem(`The test message didn’t arrive. ${error.message} Check the address and try again.`, 422);
  }
  return (await saveContactWebhook(show.id, show.ownerId, read.url)) ? Response.json({ url: read.url }) : noSuchShow();
};
