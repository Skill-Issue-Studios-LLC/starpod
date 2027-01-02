// The OpenAPI document must describe what /api/v1 really takes and answers.
// It is built from the same lists the code uses, so these tests are what
// catches a schema changed without the document.
import { describe, expect, test } from 'vitest';

import { PROBLEM_CODES, SETTINGS_FIELDS, SITE_FIELDS } from '../src/lib/agent-api';
import { openApi } from '../src/lib/openapi';
import { CreateSiteSchema, SettingsPatchSchema } from '../src/server/agents';
import { ShowSettingsSchema } from '../src/server/model';

const doc = openApi('https://starpod.studio') as {
  paths: Record<string, Record<string, { responses: Record<string, unknown>; security?: unknown[] }>>;
  components: { schemas: Record<string, { properties: Record<string, unknown>; required?: string[] }> };
};
const schema = (name: string) => doc.components.schemas[name];

describe('what it says a request takes', () => {
  test('creating a site takes exactly what the schema parses', () => {
    expect(Object.keys(schema('CreateSite').properties)).toEqual(Object.keys(CreateSiteSchema.entries));
    expect(schema('CreateSite').required).toEqual(['show']);
  });

  test('a settings patch lists every setting, and nothing else', () => {
    expect(Object.keys(schema('SettingsPatch').properties)).toEqual(Object.keys(ShowSettingsSchema.entries));
    expect(Object.keys(schema('SettingsPatch').properties)).toEqual(SETTINGS_FIELDS);
    // The patch schema takes each of them, and every one is optional.
    expect(Object.keys(SettingsPatchSchema.entries)).toEqual(SETTINGS_FIELDS);
    for (const field of SETTINGS_FIELDS) {
      expect(SettingsPatchSchema.entries[field as keyof typeof SettingsPatchSchema.entries].type).toBe('optional');
    }
  });
});

describe('what it says an answer holds', () => {
  test('a site answer lists every field, all required', () => {
    expect(Object.keys(schema('Site').properties)).toEqual(Object.keys(SITE_FIELDS));
    expect(schema('Site').required).toEqual(Object.keys(SITE_FIELDS));
  });

  test('a problem lists every code', () => {
    const code = schema('Problem').properties.error as { properties: { code: { enum: string[] } } };
    expect(code.properties.code.enum).toEqual(Object.keys(PROBLEM_CODES));
  });
});

describe('what it says about the endpoints', () => {
  test('it describes the three /api/v1 routes and their methods', () => {
    expect(Object.keys(doc.paths)).toEqual(['/api/v1/sites', '/api/v1/site', '/api/v1/site/preview']);
    expect(Object.keys(doc.paths['/api/v1/site'])).toEqual(['get', 'patch']);
  });

  test('creating needs no token, and everything else does', () => {
    expect(doc.paths['/api/v1/sites'].post.security).toEqual([]);
    for (const [path, methods] of Object.entries(doc.paths)) {
      if (path === '/api/v1/sites') continue;
      for (const method of Object.values(methods)) expect(method.security).toBeUndefined();
    }
    expect((doc as unknown as { security: unknown }).security).toEqual([{ siteToken: [] }]);
  });

  test('every response that can fail points at the problem shape', () => {
    for (const methods of Object.values(doc.paths)) {
      for (const { responses } of Object.values(methods)) {
        for (const [status, response] of Object.entries(responses)) {
          const body = (response as { content: Record<string, { schema: { $ref: string } }> }).content['application/json'];
          const expected = Number(status) >= 400 ? 'Problem' : /^(Site|Matches)$/;
          expect(body.schema.$ref.replace('#/components/schemas/', '')).toMatch(expected);
        }
      }
    }
  });
});
