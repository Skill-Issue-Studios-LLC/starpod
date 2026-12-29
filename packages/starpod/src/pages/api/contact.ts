import type { APIRoute } from 'astro';
import starpodConfig from 'virtual:starpod/config';

import { jsonError } from '../../lib/api-errors';
import { CONTACT_LIMITS, CONTACT_TIMEOUTS_MS } from '../../lib/contact';

export const prerender = false;

/** Where the layout's Hosts list links to the hosts, if any has a link. */
const hostLinks = starpodConfig.hosts.some(
  (host) => host.website ?? host.twitter ?? host.github
)
  ? 'the hosts’ links, under “Hosted by” in the sidebar or the More menu'
  : undefined;

/**
 * For the site's owner, in the server's log. Never give it the webhook's URL,
 * which is a secret, or anything the visitor wrote.
 */
const logFailure = (reason: string) =>
  console.error(`[starpod] The contact form could not send a message: ${reason}`);

/** Why a fetch failed, without its message, which can hold the URL. */
const networkReason = (error: unknown) => {
  const { name, cause } = error as Error & { cause?: { code?: unknown } };
  return typeof cause?.code === 'string' ? cause.code : name;
};

export const POST: APIRoute = async ({ request }) => {
  let data: FormData;
  try {
    data = await request.formData();
  } catch {
    return jsonError(
      400,
      'invalid_body',
      'Request body could not be parsed as form data',
      'Send a multipart/form-data or application/x-www-form-urlencoded body with name, email, and message fields.'
    );
  }

  // A field of only spaces is an empty one. Form posts send line breaks as
  // CRLF, which the form counts as one character.
  const field = (key: string) =>
    String(data.get(key) ?? '')
      .replace(/\r\n?/g, '\n')
      .trim();
  const name = field('name');
  const email = field('email');
  const message = field('message');

  // Validate the data - you'll probably want to do more than this
  if (!name || !email || !message) {
    const missing = [
      !name && 'name',
      !email && 'email',
      !message && 'message'
    ].filter(Boolean);
    return jsonError(
      400,
      'missing_fields',
      `Missing required fields: ${missing.join(', ')}`,
      'Provide name, email, and message form fields.'
    );
  }

  const tooLong = (Object.keys(CONTACT_LIMITS) as (keyof typeof CONTACT_LIMITS)[]).find(
    (key) => field(key).length > CONTACT_LIMITS[key]
  );
  if (tooLong) {
    const limit = CONTACT_LIMITS[tooLong].toLocaleString('en-US');
    return jsonError(
      400,
      'field_too_long',
      `Your ${tooLong} is too long. Keep it to ${limit} characters.`,
      `Send name, email, and message of at most ${CONTACT_LIMITS.name}, ${CONTACT_LIMITS.email}, and ${CONTACT_LIMITS.message} characters.`
    );
  }

  if (!import.meta.env.DISCORD_WEBHOOK) {
    logFailure(
      'DISCORD_WEBHOOK is not set. Set it to a Discord webhook URL, then build and deploy the site again.'
    );
    return jsonError(
      500,
      'not_configured',
      hostLinks
        ? `This form isn’t set up to send messages yet. Try ${hostLinks}.`
        : 'This form isn’t set up to send messages yet, so trying again now won’t help.',
      'The site’s owner needs to set the DISCORD_WEBHOOK environment variable, then build and deploy the site again.'
    );
  }

  const signal = AbortSignal.timeout(CONTACT_TIMEOUTS_MS.serverForDiscord);
  let failure: string | undefined;
  try {
    const webhookResponse = await fetch(import.meta.env.DISCORD_WEBHOOK, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        embeds: [
          {
            title: 'New Contact Form Submission',
            color: 0x5865f2,
            description: message,
            fields: [
              {
                name: 'Name',
                value: name,
                inline: true
              },
              {
                name: 'Email',
                value: email,
                inline: true
              }
            ],
            timestamp: new Date().toISOString()
          }
        ]
      })
    });

    if (!webhookResponse.ok) {
      failure = `Discord answered ${webhookResponse.status}`;
    }
  } catch (error) {
    if (signal.aborted) {
      logFailure('Discord took too long to answer. The message may still have arrived.');
      return jsonError(
        504,
        'delivery_unconfirmed',
        'Your message may not have been delivered',
        `Delivery took too long to confirm. Sending again may deliver it twice${hostLinks ? `, so you could also try ${hostLinks}` : ''}.`
      );
    }
    failure = `Discord could not be reached (${networkReason(error)})`;
  }
  if (failure) {
    logFailure(
      `${failure}. If this keeps happening, check that DISCORD_WEBHOOK is the URL of a webhook that still exists.`
    );
    return jsonError(
      502,
      'delivery_failed',
      `We couldn’t deliver your message. Try again in a few minutes${hostLinks ? `, or try ${hostLinks}` : ''}.`,
      'Retry in a few minutes. If it keeps failing, the site’s owner should check the DISCORD_WEBHOOK environment variable.'
    );
  }

  // Do something with the data, then return a success response
  return new Response(
    JSON.stringify({
      message: `Thanks for contacting us! We'll be in touch soon.`
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    }
  );
};

// Any other method on this endpoint gets a structured JSON 405, not an HTML
// error page.
export const ALL: APIRoute = () => {
  return jsonError(
    405,
    'method_not_allowed',
    'Only POST is supported on this endpoint',
    'Send a POST request with name, email, and message form fields.',
    { Allow: 'POST' }
  );
};
