// The one account every site made without an account belongs to until a
// podcaster claims it. Today an AI assistant makes those (agents.ts); a
// signed-out page on this site could make them the same way. It is an
// ordinary account row with no sign-in: nobody can receive mail at a
// `.invalid` address (RFC 2606), and it is never staff, so the caps in
// limits.ts apply to it in full. Kept in its own module so limits.ts and
// agents.ts can both name it.
export const HOUSE_ACCOUNT = {
  id: 'starpod-no-account',
  name: 'Sites made without an account',
  email: 'no-account@starpod.invalid'
};

/** Whether this is the house account: its sites are nobody's yet, and have their own caps. */
export const isHouseAccount = (id: string) => id === HOUSE_ACCOUNT.id;
