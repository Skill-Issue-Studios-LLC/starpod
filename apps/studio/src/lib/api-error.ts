// Why a request to Studio's own API failed, in a sentence fit to show. The
// API answers a failure with `{ error }`, a sentence of its own.

const UNREACHED = 'We could not reach Starpod. Check your connection and try again.';
const OUR_FAULT = 'Something went wrong on our side. Try again in a moment.';

/** `response` is null when no answer came, or its body was cut off. */
export async function errorOf(response: Response | null): Promise<string> {
  if (!response) return UNREACHED;
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? OUR_FAULT;
}
