import type { APIRoute } from 'astro';

import { jsonError } from '../../lib/api-errors';
import { CONTACT_LIMITS, CONTACT_TIMEOUTS_MS } from '../../lib/contact';

export const prerender = false;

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
    return jsonError(
      500,
      'not_configured',
      'The contact form is not configured on this deployment',
      'Set the DISCORD_WEBHOOK environment variable, or reach the hosts via the links on /contact.'
    );
  }

  const signal = AbortSignal.timeout(CONTACT_TIMEOUTS_MS.serverForDiscord);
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
      throw new Error(`Webhook responded with ${webhookResponse.status}`);
    }
  } catch {
    if (signal.aborted) {
      return jsonError(
        504,
        'delivery_unconfirmed',
        'Your message may not have been delivered',
        'Delivery took too long to confirm. Sending again may deliver it twice; the hosts’ links on /contact also reach them.'
      );
    }
    return jsonError(
      502,
      'delivery_failed',
      'Your message could not be delivered',
      'Try again in a few minutes, or reach the hosts via the links on /contact.'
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
