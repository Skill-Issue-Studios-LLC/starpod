import * as v from 'valibot';
import { expect, test } from 'vitest';

import { parseBody } from '../src/server/http';

const put = (body: string) => new Request('https://starpod.studio/api', { method: 'PUT', body });

test('a body the page got wrong is a sentence to show, with the fields beside it', async () => {
  for (const [body, detail] of [
    ['{"name":4}', /name/],
    ['{"na', /JSON/]
  ] as const) {
    const answer = await parseBody(put(body), v.object({ name: v.string() }));
    expect(answer).toBeInstanceOf(Response);
    expect((answer as Response).status).toBe(400);
    expect(await (answer as Response).json()).toEqual({
      error: 'Starpod could not read what this page sent. Reload the page and try again.',
      detail: expect.stringMatching(detail)
    });
  }
});
