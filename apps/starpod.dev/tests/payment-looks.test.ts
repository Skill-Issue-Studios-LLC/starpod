import { expect, test } from 'vitest';

import { nextLookMs } from '../src/lib/payment-looks';

test('the settings page looks for a payment for about two minutes, then stops', () => {
  let look = 1;
  let waited = 0;
  for (let ms = nextLookMs(look); ms !== null; ms = nextLookMs(++look)) {
    waited += ms;
    expect(look).toBeLessThan(50);
  }
  expect(waited).toBeGreaterThan(60_000);
  expect(waited).toBeLessThan(180_000);
  expect(nextLookMs(look + 100)).toBeNull();
});
