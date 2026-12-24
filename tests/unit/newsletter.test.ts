import { describe, expect, it } from 'vitest';

import { newsletterForm } from 'starpod/src/utils/newsletter';

describe('newsletterForm', () => {
  it.each([
    ['https://buttondown.com/api/emails/embed-subscribe/show', 'email', 'Buttondown'],
    ['https://buttondown.email/api/emails/embed-subscribe/show?tag=site', 'email', 'Buttondown'],
    ['https://app.kit.com/forms/123/subscriptions', 'email_address', 'Kit'],
    ['https://app.convertkit.com/forms/123/subscriptions', 'email_address', 'Kit'],
    ['https://show.us1.list-manage.com/subscribe/post?u=a&id=b', 'EMAIL', 'Mailchimp'],
    ['https://show.us1.list-manage1.com/subscribe/post?u=a&id=b', 'EMAIL', 'Mailchimp']
  ])('names the email field as %s expects it', (action, emailField, provider) => {
    expect(newsletterForm({ action })).toEqual({ action, emailField, provider });
  });

  it('reads an address copied from embed code, its ampersands escaped', () => {
    expect(
      newsletterForm({
        action: 'https://show.us1.list-manage.com/subscribe/post?u=a&amp;id=b'
      }).action
    ).toBe('https://show.us1.list-manage.com/subscribe/post?u=a&id=b');
  });

  it("takes another provider's field, and names it by its host", () => {
    expect(
      newsletterForm({ action: 'https://news.example/join', emailField: 'subscriber[email]' })
    ).toMatchObject({ emailField: 'subscriber[email]', provider: 'news.example' });
    expect(
      newsletterForm({ action: 'https://buttondown.com.evil.example/x' }).emailField
    ).toBeUndefined();
  });
});
