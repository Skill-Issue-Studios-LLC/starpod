/**
 * The innermost message: fetch's own is only "fetch failed", and Drizzle's
 * only repeats the query. An AggregateError, as a refused connection is, has
 * only a code.
 */
export function reason(error: unknown): string {
  let inner = error;
  while (inner instanceof Error && inner.cause) inner = inner.cause;
  if (!(inner instanceof Error)) return String(inner);
  return inner.message || (inner as { code?: string }).code || inner.name;
}
