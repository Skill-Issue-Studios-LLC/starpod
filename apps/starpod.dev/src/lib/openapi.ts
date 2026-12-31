// The OpenAPI document for /api/v1. Its field names and problem codes come
// from the same lists the API answers with (agent-api.ts), so renaming one
// changes the document too, and tests/openapi.test.ts checks that what the
// document lists is what the valibot schemas take.
import { CreateSiteSchema } from '../server/agents';
import {
  PROBLEM_CODES,
  SETTINGS_FIELDS,
  SITE_FIELDS,
  SITES_PER_CLIENT_PER_DAY,
  SITES_PER_CLIENT_PER_HOUR,
  UNCLAIMED_SITE_DAYS
} from './agent-api';
import { PRICE } from './product';

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const json = (schema: object) => ({ content: { 'application/json': { schema } } });

/** An object whose properties are named but whose values are left open. */
const named = (fields: Record<string, string> | string[], required?: string[]) => ({
  type: 'object',
  properties: Object.fromEntries(
    Array.isArray(fields)
      ? fields.map((field) => [field, {}])
      : Object.entries(fields).map(([field, description]) => [field, { description }])
  ),
  ...(required && { required })
});

export function openApi(origin: string): object {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Starpod Studio',
      version: '1',
      summary: 'Create a podcast website for someone from the RSS feed they already publish.',
      description:
        'An agent with no account creates a site, fills it in, builds a free preview, and hands the podcaster a claim ' +
        `link. The site token the creation answers with is the only credential. An unclaimed site is removed after ${UNCLAIMED_SITE_DAYS} days. ` +
        `An agent can never publish, pay, connect a domain or see an email address: the podcaster does that, from $${PRICE} a month.`
    },
    servers: [{ url: origin }],
    externalDocs: { description: 'What an agent can do, with examples', url: `${origin}/agents` },
    security: [{ siteToken: [] }],
    paths: {
      '/api/v1/sites': {
        post: {
          operationId: 'createSite',
          summary: 'Create a site for a show',
          description:
            'Needs no token. Send a random UUID as the Idempotency-Key header: the same one with the same body again ' +
            'within ten minutes answers with the site it already made, so a lost answer costs nothing. After that it is ' +
            `refused and you start again with a new UUID. At most ${SITES_PER_CLIENT_PER_HOUR} sites an hour and ` +
            `${SITES_PER_CLIENT_PER_DAY} a day from one address, which everyone using the same hosted assistant shares, and fewer while many are being made.`,
          security: [],
          parameters: [
            {
              name: 'Idempotency-Key',
              in: 'header',
              required: true,
              description: 'A random UUID of your own for this creation. Send it again, with the same body, to retry.',
              schema: { type: 'string', format: 'uuid' }
            }
          ],
          requestBody: { required: true, ...json(ref('CreateSite')) },
          responses: {
            '200': { description: 'More than one show answers to that name: pick one and call again.', ...json(ref('Matches')) },
            '201': { description: 'The site, with its token in `claimUrl`.', ...json(ref('Site')) },
            '400': { description: 'The body could not be read, or the Idempotency-Key is not a random UUID.', ...json(ref('Problem')) },
            '409': { description: 'That address is taken, or that Idempotency-Key was used more than ten minutes ago.', ...json(ref('Problem')) },
            '422': {
              description: 'The feed could not be read, or there is no show by that name.',
              ...json(ref('Problem'))
            },
            '413': { description: 'The body is longer than the limit.', ...json(ref('Problem')) },
            '429': { description: 'A limit was reached.', ...json(ref('Problem')) },
            '503': { description: 'Something on our side failed. Try again in a minute.', ...json(ref('Problem')) }
          }
        }
      },
      '/api/v1/site': {
        get: {
          operationId: 'getSite',
          summary: 'Read the site the token names',
          responses: {
            '200': { description: 'The site.', ...json(ref('Site')) },
            '401': { description: 'No token, or one that no longer works.', ...json(ref('Problem')) },
            '503': { description: 'Something on our side failed. Try again in a minute.', ...json(ref('Problem')) }
          }
        },
        patch: {
          operationId: 'updateSettings',
          summary: "Change some of the site's settings",
          description: 'Only the settings you send change. Every address must start with http:// or https://.',
          requestBody: { required: true, ...json(ref('SettingsPatch')) },
          responses: {
            '200': { description: 'The site, with the settings as they are now.', ...json(ref('Site')) },
            '401': { description: 'No token, or one that no longer works.', ...json(ref('Problem')) },
            '413': { description: 'The body is longer than the limit.', ...json(ref('Problem')) },
            '422': {
              description: 'Settings that would stop the site being published or are too big to store, named in `fields`.',
              ...json(ref('Problem'))
            },
            '503': { description: 'Something on our side failed. Try again in a minute.', ...json(ref('Problem')) }
          }
        }
      },
      '/api/v1/site/preview': {
        post: {
          operationId: 'buildPreview',
          summary: "Build the site's preview again",
          responses: {
            '202': { description: 'The preview is building. Read the site until it is ready.', ...json(ref('Site')) },
            '401': { description: 'No token, or one that no longer works.', ...json(ref('Problem')) },
            '429': { description: 'A build limit was reached.', ...json(ref('Problem')) },
            '503': { description: 'The build could not be started, or something else on our side failed.', ...json(ref('Problem')) }
          }
        }
      }
    },
    components: {
      securitySchemes: {
        siteToken: {
          type: 'http',
          scheme: 'bearer',
          description: "The token from the site's claim link. It reads and edits that one site until it is claimed."
        }
      },
      schemas: {
        CreateSite: {
          ...named(Object.keys(CreateSiteSchema.entries), ['show']),
          properties: {
            show: { type: 'string', minLength: 1, description: "The show's name, a link to it, or its RSS feed address." },
            appleId: { type: 'string', pattern: '^\\d{1,20}$', description: "Apple Podcasts' number, from an earlier `matches`." },
            slug: { type: 'string', description: 'The address to ask for. One is suggested from the title.' }
          }
        },
        SettingsPatch: {
          ...named(SETTINGS_FIELDS),
          description: 'The settings to change. Read the site first and send back the parts you changed.'
        },
        Site: named(SITE_FIELDS, Object.keys(SITE_FIELDS)),
        Matches: {
          type: 'object',
          required: ['matches'],
          properties: {
            matches: {
              type: 'array',
              description: "Shows as Apple Podcasts lists them. Call again with one's `appleId` and its `feedUrl` as `show`.",
              items: {
                type: 'object',
                required: ['appleId', 'title', 'feedUrl'],
                properties: {
                  appleId: { type: 'string' },
                  title: { type: 'string' },
                  author: { type: 'string' },
                  artwork: { type: 'string' },
                  feedUrl: { type: 'string' }
                }
              }
            }
          }
        },
        Problem: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string', enum: Object.keys(PROBLEM_CODES), description: codeList() },
                message: { type: 'string', description: 'One sentence saying what to do about it.' },
                fields: {
                  type: 'array',
                  description: 'For invalid_settings: which settings are wrong.',
                  items: {
                    type: 'object',
                    required: ['field', 'message'],
                    properties: { field: { type: 'string' }, message: { type: 'string' } }
                  }
                }
              }
            }
          }
        }
      }
    }
  };
}

const codeList = () =>
  Object.entries(PROBLEM_CODES)
    .map(([code, when]) => `${code}: ${when}`)
    .join(' ');
