import { describe, expect, it } from 'vitest';

import { dasherize } from 'starpod/src/utils/dasherize';

describe('dasherize', () => {
  it.each([
    ['Cafe\u0301 Résumé', 'caf\u00e9-résumé'],
    ["Cafe'\u0301", 'caf\u00e9'],
    ['আজ কী হ\u09df', 'আজ-কী-হ\u09af\u09bc']
  ])('gives %s the spelling its file has', (title, slug) => {
    expect(dasherize(title)).toBe(slug);
    expect(dasherize(title)).toBe(dasherize(title).normalize());
  });
});
