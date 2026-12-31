// Sends a contact form message to the webhook a show's owner chose, in the
// words that Discord, Slack or anything else takes. The address is a secret:
// whoever has it can post there. So no error or log here may hold it.
import { webhookKind } from '../lib/webhook';
import type { ContactMessage } from './platform/types';
import { NotPublic, postPublic } from './public-fetch';

/** Leaves the mailer most of the time that contact.ts has, for a message the webhook doesn't take. */
const WEBHOOK_ANSWERS_MS = 4000;

/** Why the webhook didn't take a message, with nothing of its address. */
export class WebhookFailed extends Error {}

type Said = Pick<ContactMessage, 'show' | 'name' | 'replyTo' | 'message'>;

/** Discord's limits: https://docs.discord.com/developers/resources/message#embed-object-embed-limits */
const EMBED_TITLE = 256;
const EMBED_TEXT = 4096;

/** `[words](address)` would hide where a visitor's link goes. */
const noHiddenLinks = (text: string) => text.replace(/[\\[]/g, '\\$&');

function forDiscord(address: string, { show, name, replyTo, message }: Said) {
  const description = noHiddenLinks(message);
  // Email has room for all of it.
  if (description.length > EMBED_TEXT) throw new WebhookFailed('The message is too long for Discord.');
  const url = new URL(address);
  // The same webhook, but for Slack's words, in which a visitor could ping everyone.
  url.pathname = url.pathname.replace(/\/slack\/?$/, '');
  // Otherwise Discord says all is well before it has tried.
  url.searchParams.set('wait', 'true');
  return {
    url: url.href,
    body: {
      embeds: [
        {
          title: `New message for ${show}`.slice(0, EMBED_TITLE),
          description,
          fields: [
            { name: 'Name', value: noHiddenLinks(name), inline: true },
            { name: 'Email', value: replyTo, inline: true }
          ]
        }
      ],
      allowed_mentions: { parse: [] }
    }
  };
}

/** Slack reads `<…>` as links and as mentions, such as `<!channel>`, unless it is escaped. */
const slackText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function request(address: string, said: Said): { url: string; body: object } {
  const { show, name, replyTo, message } = said;
  switch (webhookKind(address)) {
    case 'discord':
      return forDiscord(address, said);
    case 'slack':
      return {
        url: address,
        body: { text: slackText(`New message for ${show}\nFrom ${name} (${replyTo})\n\n${message}`), mrkdwn: false }
      };
    case 'other':
      return { url: address, body: { show, name, email: replyTo, message } };
  }
}

/** Posts the message. Throws WebhookFailed unless the webhook says it took it. */
export async function postToWebhook(address: string, said: Said): Promise<void> {
  const { url, body } = request(address, said);
  let status: number;
  try {
    status = await postPublic(url, body, { timeout: WEBHOOK_ANSWERS_MS });
  } catch (error) {
    // The error's own message can hold the address.
    if (error instanceof NotPublic) throw new WebhookFailed('It isn’t on the public internet.');
    const slow = error instanceof Error && error.name === 'TimeoutError';
    throw new WebhookFailed(slow ? 'It took too long to answer.' : 'We couldn’t reach it.');
  }
  if (status < 200 || status > 299) throw new WebhookFailed(`It answered with an error (${status}).`);
}
