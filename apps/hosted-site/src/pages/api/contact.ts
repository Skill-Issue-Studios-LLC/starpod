// Takes the place of the starpod package's own /api/contact, which posts to
// a Discord webhook that no hosted site has. This one hands the message to
// Studio, which checks it, emails the show's owner, and words every answer.
import type { APIRoute } from 'astro';
import { jsonError } from 'starpod/src/lib/api-errors';

// Holds the token that says which show this is, so only server code may import it.
import contact from '../../../contact.json';

export { ALL } from 'starpod/src/pages/api/contact';

export const prerender = false;

/** Longer than Studio waits for the mailer, and shorter than the form waits for this. */
const STUDIO_ANSWERS_MS = 15_000;

export const POST: APIRoute = async ({ request }) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError(
      400,
      'invalid_body',
      'Request body could not be parsed as form data',
      'Send a multipart/form-data or application/x-www-form-urlencoded body with name, email, and message fields.'
    );
  }
  const field = (key: string) => {
    const value = form.get(key);
    return typeof value === 'string' ? value : '';
  };

  const signal = AbortSignal.timeout(STUDIO_ANSWERS_MS);
  try {
    const answer = await fetch(contact.url, {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: {
        authorization: `Bearer ${contact.token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        // Studio sees this server's address, not the visitor's. Vercel sets
        // this header itself, so a visitor can't pick what it says.
        visitor: request.headers.get('x-real-ip'),
        name: field('name'),
        email: field('email'),
        message: field('message')
      })
    });
    const retryAfter = answer.headers.get('retry-after');
    return Response.json(await answer.json(), {
      status: answer.status,
      headers: retryAfter ? { 'retry-after': retryAfter } : undefined
    });
  } catch (error) {
    if (signal.aborted) {
      console.error('[contact] Studio took too long to answer. The message may still have arrived.');
      return jsonError(
        504,
        'delivery_unconfirmed',
        'Your message may not have been delivered',
        'Delivery took too long to confirm. It may still arrive, so wait a few minutes before you send it again.'
      );
    }
    console.error('[contact] Studio could not be reached', error);
    return jsonError(
      502,
      'delivery_failed',
      'We couldn’t deliver your message. Try again in a few minutes.',
      'Retry in a few minutes.'
    );
  }
};
