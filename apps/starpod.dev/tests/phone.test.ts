import { expect, test } from 'vitest';

import { toE164 } from '../src/components/domain/countries';

test.each([
  ['(415) 555-0123', 'US', '+14155550123'],
  ['020 7123 4567', 'GB', '+442071234567'],
  ['+61 2 9374 4000', 'US', '+61293744000'],
  ['0049 30 1234567', 'US', '+49301234567'],
  ['555', 'US', null],
  ['', 'US', null]
])('%s in %s is %s', (typed, country, e164) => {
  expect(toE164(typed, country)).toBe(e164);
});
