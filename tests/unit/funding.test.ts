import { describe, expect, it } from 'vitest';

import { parseFeed } from 'starpod/src/lib/feed';
import { supportLink } from 'starpod/src/lib/funding';

const tagsIn = (tags: string) =>
  parseFeed(`<rss><channel><title>Show</title>${tags}</channel></rss>`).funding;

describe('supportLink', () => {
  it("takes the feed's words and URL", () => {
    const tags = tagsIn(
      '<podcast:funding url="https://x.test/join?a=1&amp;b=2">Join\n  the &amp; club</podcast:funding>'
    );

    expect(supportLink(tags, undefined)).toEqual({
      label: 'Join the & club',
      url: 'https://x.test/join?a=1&b=2'
    });
  });

  it.each(['007', '1.00'])('keeps the label %s as the feed writes it', (label) => {
    expect(
      supportLink(tagsIn(`<podcast:funding url="https://x.test/">${label}</podcast:funding>`), undefined)
        ?.label
    ).toBe(label);
  });

  it('words a tag that has no text', () => {
    expect(supportLink(tagsIn('<podcast:funding url="https://x.test/"/>'), undefined)?.label).toBe(
      'Support the show'
    );
  });

  it('passes over a tag that is not a web address', () => {
    const unsafe =
      '<podcast:funding url="javascript:alert(1)">No</podcast:funding><podcast:funding>No</podcast:funding><podcast:funding url="">No</podcast:funding>';

    expect(supportLink(tagsIn(unsafe), undefined)).toBeUndefined();
    expect(
      supportLink(
        tagsIn(`${unsafe}<podcast:funding url="https://x.test/">Yes</podcast:funding>`),
        undefined
      )?.label
    ).toBe('Yes');
  });

  it('is nothing without a tag', () => {
    expect(supportLink(tagsIn(''), undefined)).toBeUndefined();
  });

  it("lets the config replace or hide the feed's", () => {
    const tags = tagsIn('<podcast:funding url="https://x.test/">Feed</podcast:funding>');

    expect(supportLink(tags, { url: 'https://y.test/' })).toEqual({
      label: 'Support the show',
      url: 'https://y.test/'
    });
    expect(supportLink(tags, false)).toBeUndefined();
  });
});
