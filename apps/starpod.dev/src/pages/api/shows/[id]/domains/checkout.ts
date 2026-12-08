import type { APIRoute } from 'astro';
import * as v from 'valibot';

import { checkoutDomain } from '../../../../../server/domains';
import { ContactSchema } from '../../../../../server/model';
import { ownedShow, problem } from '../../../../../server/owner';

export const prerender = false;

const CheckoutSchema = v.object({
  name: v.pipe(v.string(), v.maxLength(253)),
  contact: ContactSchema,
  /** Where to come back to: a path on this site. */
  returnTo: v.pipe(v.string(), v.regex(/^\/(?![/\\])/), v.maxLength(500))
});

/** Quotes the name again, then sends the customer to pay for it. */
export const POST: APIRoute = async ({ params, request, url }) => {
  const owned = await ownedShow(request, params.id);
  if (owned instanceof Response) return owned;
  const body = v.safeParse(
    CheckoutSchema,
    await request.json().catch(() => null)
  );
  if (!body.success) {
    const field = v.getDotPath(body.issues[0]);
    return problem(
      400,
      field
        ? `Check ${field.replace('contact.', '')}.`
        : 'Something in the form is missing.'
    );
  }
  const { name, contact, returnTo } = body.output;
  const back = new URL(returnTo, url.origin);
  const paid = new URL(back);
  paid.searchParams.set('domain', name);
  const result = await checkoutDomain(owned.show, {
    name,
    contact,
    email: owned.signedIn.user.email,
    successUrl: paid.href,
    cancelUrl: back.href
  });
  return result.ok
    ? Response.json(result.value)
    : problem(result.status, result.message);
};
