import { expect, test } from 'vitest';

import { asksForMarkdown } from '../src/lib/not-found';

test.each([
  ['text/markdown', true],
  ['Text/Markdown', true],
  ['text/html, text/markdown;q=0.5', true],
  ['text/html, text/markdown;q=0', false],
  ['text/html, text/markdown; q=0.000', false],
  ['text/html,*/*;q=0.8', false],
  [null, false]
])('Accept: %s asks for markdown: %s', (accept, asks) => {
  expect(asksForMarkdown(accept)).toBe(asks);
});
