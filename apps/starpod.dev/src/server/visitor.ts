// Who a signed-out visitor is to the caps. The preview page at /preview
// reads a show's feed for anybody, with no sign-in, so there is no account to
// count against. It is not an account row and never becomes one: nothing a
// visitor does writes a show, a build or a user. Kept in its own module, as
// the house account is, so limits.ts and peek.ts can both name it.
export const VISITOR = {
  // Not a UUID, so it can never be an account's id.
  id: 'starpod-visitor',
  email: ''
};

/** Whether this is a signed-out visitor: their lookups have budgets of their own. */
export const isVisitor = (id: string) => id === VISITOR.id;
